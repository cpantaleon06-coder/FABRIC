// Capsules from a terminal, for coding agents (Claude Code, Codex) and people.
//
//   pnpm capsule command --claim "<what the work does>" [--model M] [--agent A] [--out F] -- <command...>
//       Run the command, then write a sealed capsule: PASS when it exits 0 (or --expect N).
//   pnpm capsule verify <file>
//       Check the schema and the seal, and re-grade an exam capsule's own output.
//   pnpm capsule rerun <file> [--yes] [--model M] [--agent A] [--out F]
//       Run a command capsule's check again here and write a child capsule. The command
//       comes from the file, so it is only printed unless --yes is given.
//
// Exit codes: 0 PASS, 1 FAIL, 3 CANNOT CHECK or a changed capsule, 2 usage error.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { agentFingerprint, regrade, sealCapsule, sha256, verifyCapsule, type Capsule, type Grade } from "./index.ts";

const LOG_TAIL = 4000; // characters of output kept in the capsule; the whole log is hashed

const usage = (msg: string): never => {
  console.error(`${msg}\nUsage: pnpm capsule command --claim TEXT [--model M] [--agent A] [--out FILE] [--expect N] -- CMD...\n       pnpm capsule verify FILE\n       pnpm capsule rerun FILE [--yes] [--model M] [--agent A] [--out FILE]`);
  process.exit(2);
};
const exitFor = (g: Grade) => (g.verdict === "PASS" ? 0 : g.verdict === "FAIL" ? 1 : 3);

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    claim: { type: "string" },
    model: { type: "string", default: "unknown" },
    agent: { type: "string" },
    out: { type: "string" },
    expect: { type: "string", default: "0" },
    yes: { type: "boolean", default: false },
  },
});
const [verb, ...rest] = positionals;

// Run a command with no shell, so the capsule's command is exactly what ran.
async function runCommand(argv: string[], expect: number, base: { claim: string; parent?: string }): Promise<Capsule> {
  const t0 = performance.now();
  const r = spawnSync(argv[0], argv.slice(1), { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const log = `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? String(r.error) : ""}`;
  const code = r.status;
  const command = argv.map((a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : JSON.stringify(a))).join(" ");
  const limits = {};
  const result: Grade =
    code == null ? { verdict: "CANNOT CHECK", reason: r.error ? `did not run: ${r.error.message}` : `stopped by ${r.signal}` }
    : code === expect ? { verdict: "PASS", reason: `exit code ${code}` }
    : { verdict: "FAIL", reason: `exit code ${code}, expected ${expect}` };
  return sealCapsule({
    capsule_version: 1,
    id: `cmd-${new Date().toISOString()}`.replace(/[^A-Za-z0-9._-]+/g, "-"),
    created_at: new Date().toISOString(),
    ...(base.parent ? { parent: base.parent } : {}),
    author: { agent: opt.agent ?? process.env.FABRIC_AGENT ?? "unknown" },
    claim: base.claim,
    output: { text: log.slice(-LOG_TAIL) },
    evidence: [{ kind: "log", ref: `${command} (${Math.round(performance.now() - t0)} ms, ${log.length} characters of output)`, sha256: await sha256(log) }],
    check: { kind: "command", command, expect_exit_code: expect },
    setup: { model: opt.model!, tools: [], limits, agent_fingerprint: await agentFingerprint({ network: { command }, model: opt.model!, tools: [], limits }) },
    cost: { usd: null },
    result,
  });
}

function save(capsule: Capsule) {
  const text = JSON.stringify(capsule, null, 2) + "\n";
  if (opt.out) writeFileSync(opt.out, text);
  else process.stdout.write(text);
  console.error(`${capsule.result.verdict}: ${capsule.result.reason}${opt.out ? ` (wrote ${opt.out})` : ""}`);
}

async function load(file: string) {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (err: any) {
    return usage(`Cannot read ${file}: ${err.message}`);
  }
  const v = await verifyCapsule(data);
  if (!v.ok) {
    console.error(`Not a valid capsule:\n  ${v.errors.join("\n  ")}`);
    process.exit(3);
  }
  return v;
}

if (verb === "command") {
  if (!opt.claim) usage("--claim is required");
  if (!rest.length) usage("Give the command after --");
  const c = await runCommand(rest, Number(opt.expect), { claim: opt.claim! });
  save(c);
  process.exit(exitFor(c.result));
} else if (verb === "verify") {
  if (!rest[0]) usage("Give a capsule file");
  const { capsule, intact } = await load(rest[0]);
  console.log(`Seal: ${intact ? "intact" : "CHANGED after it was written"}`);
  console.log(`Author says: ${capsule.result.verdict} (${capsule.result.reason}) on ${capsule.setup.model}`);
  const g = await regrade(capsule);
  console.log(`Re-graded here: ${g.verdict} (${g.reason})`);
  process.exit(intact ? exitFor(g) : 3);
} else if (verb === "rerun") {
  if (!rest[0]) usage("Give a capsule file");
  const { capsule, intact } = await load(rest[0]);
  if (!intact) {
    console.error("The capsule changed after it was written; not re-running it.");
    process.exit(3);
  }
  if (capsule.check.kind !== "command") {
    console.error("This is an exam capsule: re-run it on the site, in Check a capsule, with your own model.");
    process.exit(3);
  }
  // The file names the command: show it, and run it only when the person says so.
  console.error(`The capsule's check runs:\n  ${capsule.check.command}`);
  if (!opt.yes) {
    console.error("Read it, then run again with --yes to run it here.");
    process.exit(3);
  }
  const argv = JSON.parse(`[${capsule.check.command.match(/"(?:[^"\\]|\\.)*"|\S+/g)!.map((t) => (t.startsWith('"') ? t : JSON.stringify(t))).join(",")}]`);
  const mine = await runCommand(argv, capsule.check.expect_exit_code ?? 0, { claim: capsule.claim, parent: capsule.digest });
  console.error(`Author says: ${capsule.result.verdict} on ${capsule.setup.model}. Your result: ${mine.result.verdict} on ${mine.setup.model}.`);
  save(mine);
  process.exit(exitFor(mine.result));
} else {
  usage(verb ? `Unknown command ${verb}` : "Give a command");
}
