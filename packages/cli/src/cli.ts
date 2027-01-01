// Capsules from a terminal, for coding agents (Claude Code, Codex) and people.
//
//   pnpm capsule command --claim "<what the work does>" [--model M] [--agent A] [--out F] -- <command...>
//       Run the command, then write a sealed capsule: PASS when it exits 0 (or --expect N).
//   pnpm capsule verify <file>
//       Check the schema and the seal, and re-grade an exam capsule's own output.
//   fabric rerun <file> [--yes] [--model M] [--agent A] [--out F]
//       Run a command capsule's check again here and write a child capsule. The command
//       comes from the file, so it is only printed unless --yes is given.
//
// Exit codes: 0 PASS, 1 FAIL, 3 CANNOT CHECK or a changed capsule, 2 usage error.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { openWindow, usualFolder } from "./folder.ts";
import { openBrowser, openWorkspace } from "./open.ts";
import { addTask, claimTask, dropTask, encodeCommand, findProject, readBoard, saveRun, splitCommand, type TaskView } from "./tasks.ts";
import { work } from "./work.ts";
import { compareRuns, canonicalJson, agentFingerprint, buildPassport, regrade, validatePassport, sealCapsule, sha256, verifyCapsule, type Capsule, type Grade } from "@fabric/core";

const LOG_TAIL = 4000; // characters of output kept in the capsule; the whole log is hashed

const usage = (msg: string, code = 2): never => {
  console.error(`${msg}\nUsage: fabric run --claim TEXT [--no-log] [--revision SHA] [--model M] [--agent A] [--out FILE] [--expect N] -- CMD...\n       fabric inspect|verify FILE [--json]\n       fabric compare PARENT CHILD [--json]\n       fabric help\n       fabric rerun FILE [--yes] [--digest SHA] [--no-log] [--revision SHA] [--model M] [--agent A] [--out FILE]
       fabric task add GOAL [--after ID,ID] [--expect N] -- CMD...
       fabric task list [--json]
       fabric task take [ID] --agent A
       fabric task done|check ID --agent A [--model M] [--yes]
       fabric task drop ID --agent A
       fabric work --agent A [--minutes 15] [--yes] -- AGENT CMD...   (works the board by itself)
       fabric open [PROJECT] [--port 4173] [--no-browser]
       fabric passport --site DIR --url SITE_URL [--out FILE] CAPSULE...`);
  process.exit(code);
};
const exitFor = (g: Grade) => (g.verdict === "PASS" ? 0 : g.verdict === "FAIL" ? 1 : 3);

function argumentsForCli() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
        "no-log": { type: "boolean" },
        revision: { type: "string" },
        digest: { type: "string" },
        claim: { type: "string" },
        model: { type: "string", default: "unknown" },
        agent: { type: "string" },
        out: { type: "string" },
        expect: { type: "string", default: "0" },
        yes: { type: "boolean", default: false },
        after: { type: "string", default: "" },
        minutes: { type: "string", default: "15" },
        port: { type: "string", default: "4173" },
        "no-browser": { type: "boolean" },
        site: { type: "string" },
        url: { type: "string" },
      },
    });
  } catch (err: any) { return usage(err.message); }
}
const { values: opt, positionals } = argumentsForCli();
const [verb, ...rest] = positionals;
if (opt.help || verb === "help") usage("Fabric CLI", 0);
if (opt.version) {
  console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
  process.exit(0);
}
if (opt.revision !== undefined && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(opt.revision)) usage("Use a full Git commit ID");
if (opt.json && !["inspect", "verify", "compare", "task"].includes(verb)) usage("--json requires inspect, verify, compare or task list");

// Run a command with no shell, so the capsule's command is exactly what ran.
async function runCommand(argv: string[], expect: number, base: { claim: string; parent?: string; cwd?: string; timeout?: number; seen?: (log: string) => void }): Promise<Capsule> {
  const command = encodeCommand(argv);
  if (opt.out && existsSync(opt.out)) usage("Choose a new output file");
  if ((opt.agent ?? process.env.FABRIC_AGENT ?? "").length > 200 || !opt.model || opt.model.length > 200) usage("Invalid agent or model label");
  if (argv.some(a => a.includes("\0"))) usage("An argument contains a null byte");
  if (!argv[0] || command.length > 3900) usage("Expected a nonempty command of at most 3900 characters");
  if (!Number.isInteger(expect) || expect < 0 || expect > 255) usage("--expect must be an exit code from 0 to 255");
  const t0 = performance.now();
  const r = spawnSync(argv[0], argv.slice(1), { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, cwd: base.cwd, timeout: base.timeout });
  const log = `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? String(r.error) : ""}`;
  if (base.cwd) process.stderr.write(log.slice(-LOG_TAIL)); // a task keeps no log, so show it here
  base.seen?.(log);
  const code = r.status;
  const limits = {};
  const result: Grade =
    r.error ? { verdict: "CANNOT CHECK", reason: `could not complete the command: ${r.error.message}` }
    : code == null ? { verdict: "CANNOT CHECK", reason: `stopped by ${r.signal}` }
    : code === expect ? { verdict: "PASS", reason: `exit code ${code}` }
    : { verdict: "FAIL", reason: `exit code ${code}, expected ${expect}` };
  return sealCapsule({
    capsule_version: 1,
    id: `cmd-${new Date().toISOString()}`.replace(/[^A-Za-z0-9._-]+/g, "-"),
    created_at: new Date().toISOString(),
    ...(base.parent ? { parent: base.parent } : {}),
    author: { agent: opt.agent ?? process.env.FABRIC_AGENT ?? "unknown" },
    claim: base.claim,
    output: opt["no-log"] ? { files: [] } : { text: log.slice(-LOG_TAIL) },
    evidence: [{ kind: "log", ref: `${command} (${Math.round(performance.now() - t0)} ms, ${log.length} characters of output)`, sha256: await sha256(log) },
      ...(opt.revision ? [{ kind: "quote" as const, ref: "git:" + opt.revision }] : [])],
    check: { kind: "command", command, expect_exit_code: expect },
    setup: { model: opt.model!, tools: [], limits, agent_fingerprint: await agentFingerprint({ network: { command }, model: opt.model!, tools: [], limits }) },
    cost: { usd: null },
    result,
  });
}

function save(capsule: Capsule) {
  const text = JSON.stringify(capsule, null, 2) + "\n";
  if (opt.out) writeFileSync(opt.out, text, { flag: "wx", mode: 0o600 });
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
    if (opt.json) console.log(JSON.stringify({ intact: false, errors: v.errors }));
    else console.error(`Not a valid capsule:\n  ${v.errors.join("\n  ")}`);
    process.exit(3);
  }
  return v;
}

function revisionOf(c: Capsule) {
  return c.evidence.find(e => e.kind === "quote" && /^git:(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(e.ref))?.ref.slice(4) ?? null;
}

// Text from a file can hold terminal control codes.
const plain = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
const line = (v: TaskView) => plain(`${v.id}  [${v.state}]${v.holder ? ` ${v.holder}` : ""}  ${v.task?.goal ?? ""}${v.note ? `  (${v.note})` : ""}`);

// Runs a task's check and keeps the sealed result on the board.
async function record(project: string, v: TaskView, kind: "work" | "review", more: { timeout?: number; seen?: (log: string) => void } = {}): Promise<Capsule> {
  const { command, expect_exit_code } = v.task!.check;
  opt["no-log"] = true; // the board is shared, and a log can hold private paths
  const c = await runCommand(splitCommand(command), expect_exit_code, { claim: v.task!.goal, cwd: project, ...(kind === "review" ? { parent: v.work!.digest } : {}), ...more });
  // A check that could not run says nothing about the work, so it is not kept.
  if (c.result.verdict !== "CANNOT CHECK") saveRun(project, v.id, kind, kind === "review" ? v.next - 1 : v.next, c);
  return c;
}

// An agent that works the board by itself, after the person has read every command that it will run.
async function worker(argv: string[]): Promise<number> {
  const project = findProject(process.cwd()), agent = (opt.agent ?? "").trim(), minutes = Number(opt.minutes);
  if (!project) throw new Error("No tasks here yet. Add one with fabric task add.");
  if (!agent || agent.length > 200) usage("Say who works with --agent, such as claude-code or codex");
  if (!argv.length) usage("Give the agent's own command after --, such as: codex exec");
  if (!(minutes > 0 && minutes <= 240)) usage("--minutes must be more than 0, and 240 at most");
  const agreed = new Set((await readBoard(project)).flatMap((v) => v.task && v.state !== "done" ? [v.task.check.command] : []));
  console.error(`In ${project}, ${plain(agent)} will run these until every task is done or you press Ctrl+C:\n  ${plain(encodeCommand(argv))} "<the task>"\n${[...agreed].map((c) => `  ${plain(c)}`).join("\n")}`);
  if (!opt.yes) { console.error("Read them, then run again with --yes. Tasks added later with another command are not run."); return 3; }
  return work({ project, agent, argv, minutes, agreed, say: (t) => console.error(`[${plain(agent)}] ${plain(t)}`), check: async (v, kind) => {
    let log = "";
    const c = await record(project, v, kind, { timeout: minutes * 60_000, seen: (l) => { log = l; } });
    return { ...c.result, log };
  } });
}

// The board's commands, for agents and people. Returns the exit code.
async function task(verb: string | undefined, args: string[]): Promise<number> {
  const project = findProject(process.cwd()) ?? process.cwd();
  if (verb === "add") {
    const [goal, ...argv] = args;
    if (!goal || !argv.length) usage("Give the goal in quotes, and after -- the command that decides if it is done");
    const expect = Number(opt.expect);
    const id = await addTask(project, { goal, check: { kind: "command", command: encodeCommand(argv), expect_exit_code: expect }, after: opt.after!.split(",").filter(Boolean), by: opt.agent ?? process.env.FABRIC_AGENT ?? "unknown" });
    console.log(id);
    return 0;
  }
  const board = await readBoard(project);
  if (verb === "list") {
    console.log(opt.json ? JSON.stringify(board) : board.map(line).join("\n") || "No tasks yet. Add one with fabric task add.");
    return 0;
  }
  if (!["take", "done", "check", "drop"].includes(verb ?? "")) usage("fabric task add, list, take, done, check or drop");
  const agent = (opt.agent ?? process.env.FABRIC_AGENT ?? "").trim();
  if (!agent || agent.length > 200) usage("Say who you are with --agent, such as claude-code or codex");
  const found = args[0] ? board.filter((v) => v.id.startsWith(args[0])) : verb === "take" ? board.filter((v) => v.state === "open") : usage("Give the task's ID");
  if (args[0] && found.length !== 1) throw new Error(found.length ? `${args[0]} matches ${found.length} tasks.` : `No task ${args[0]}. Run fabric task list.`);

  if (verb === "take") {
    // Without an ID: the first task that no other agent takes before this one.
    const mine = found.find((v) => v.state === "open" && claimTask(project, v.id, agent));
    if (!mine) throw new Error(args[0] ? `Not open: ${line(found[0])}` : "No open task.");
    console.log(plain(`${mine.id} is yours.\nGoal: ${mine.task!.goal}`) + `\nIt is done when this passes: ${plain(mine.task!.check.command)}`);
    return 0;
  }
  const [v] = found;
  if (verb === "check") {
    if (v.state !== "to review") throw new Error(`Not ready to check: ${line(v)}`);
    if (v.work!.author?.agent === agent) throw new Error("You did this work. Another agent must check it.");
  } else {
    if (!["taken", "check failed", "disagreement"].includes(v.state)) throw new Error(`Not in progress: ${line(v)}`);
    if (v.holder !== agent) throw new Error(`${plain(v.holder!)} has this task.`);
  }
  if (verb === "drop") { dropTask(project, v.id); console.log(`${v.id} is open again.`); return 0; }

  console.error(`This runs in ${project}:\n  ${plain(v.task!.check.command)}`);
  if (!opt.yes) { console.error("Read it, then run again with --yes."); return 3; }
  const c = await record(project, v, verb === "check" ? "review" : "work");
  if (c.result.verdict === "CANNOT CHECK") throw new Error(`Not recorded: ${c.result.reason}`);
  console.log(line((await readBoard(project)).find((o) => o.id === v.id)!));
  return exitFor(c.result);
}

if (verb === "work") {
  process.exitCode = await worker(rest).catch((err) => { console.error(err.message); return 3; });
} else if (verb === "command" || verb === "run") {
  if (!opt.claim?.trim() || opt.claim.length > 2000) usage("Give a claim of 1 to 2000 characters");
  if (!rest.length) usage("Give the command after --");
  if (!/^\d+$/.test(opt.expect)) usage("--expect requires a numeric exit code");
  const c = await runCommand(rest, Number(opt.expect), { claim: opt.claim! });
  save(c);
  process.exitCode = exitFor(c.result);
} else if (verb === "verify" || verb === "inspect") {
  if (rest.length !== 1) usage("Give one capsule file");
  const { capsule, intact } = await load(rest[0]);
  const grade = verb === "verify" && intact ? await regrade(capsule) : null;
  const summary = { intact, digest: capsule.digest, revision: revisionOf(capsule), agent: capsule.author?.agent, check: capsule.check, recorded: capsule.result, grade };
  if (opt.json) console.log(JSON.stringify(summary));
  else {
    console.log("Seal: " + (intact ? "intact" : "CHANGED after it was written"));
    console.log("Check: " + JSON.stringify(capsule.check));
    console.log("Digest: " + capsule.digest);
    console.log("Author says: " + capsule.result.verdict);
    if (grade) console.log("Re-graded here: " + grade.verdict + " (" + grade.reason + ")");
  }
  process.exitCode = !intact ? 3 : grade ? exitFor(grade) : 0;
} else if (verb === "compare") {
  if (rest.length !== 2) usage("Give a parent and its re-run");
  const [a, b] = await Promise.all(rest.map(load));
  const parent = a.capsule, child = b.capsule;
  const linked = a.intact && b.intact && child.parent === parent.digest &&
    canonicalJson(parent.check) === canonicalJson(child.check);
  const describe = (c: Capsule) => ({ digest: c.digest, agent: c.author?.agent, verdict: c.result.verdict,
    revision: revisionOf(c) });
  const compared = compareRuns(parent, child);
  const knownModels = ![parent.setup.model, child.setup.model].includes("unknown");
  const comparison = linked ? { ...compared, sameModel: knownModels ? compared.sameModel : null } : null;
  const report = { linked, parent: describe(parent), child: describe(child), comparison };
  if (opt.json) console.log(JSON.stringify(report));
  else console.log(linked ? "Recorded results: " + parent.result.verdict + " -> " + child.result.verdict
    : "Cannot compare: check both seals, the parent digest and the command.");
  process.exitCode = !comparison || comparison.agree === null ? 3 :
    comparison.agree && child.result.verdict === "PASS" ? 0 : 1;
} else if (verb === "rerun") {
  if (rest.length !== 1) usage("Give one capsule file");
  const { capsule, intact } = await load(rest[0]);
  if (!intact) {
    console.error("The capsule changed after it was written; not re-running it.");
    process.exit(3);
  }
  if (opt.digest !== undefined && opt.digest !== capsule.digest) {
    console.error("This capsule differs from the reviewed digest.");
    process.exit(3);
  }
  if (capsule.check.kind !== "command") {
    console.error("This is an exam capsule: re-run it on the site, in Check a capsule.");
    process.exit(3);
  }
  // The file names the command: show it, and run it only when the person says so.
  console.error("Check: " + JSON.stringify(capsule.check) + "\nDigest: " + capsule.digest);
  if (!opt.yes) {
    console.error("Read it, then run again with --yes to run it here.");
    process.exit(3);
  }
  let argv: string[];
  try {
    argv = splitCommand(capsule.check.command);
  } catch { usage("Malformed command"); }
  if (encodeCommand(argv) !== capsule.check.command) usage("Unexpected command encoding");
  if (capsule.output.text === undefined) opt["no-log"] = true;
  const mine = await runCommand(argv, capsule.check.expect_exit_code ?? 0, { claim: capsule.claim, parent: capsule.digest });
  console.error(`Author says: ${capsule.result.verdict} on ${capsule.setup.model}. Your result: ${mine.result.verdict} on ${mine.setup.model}.`);
  save(mine);
  process.exitCode = exitFor(mine.result);
} else if (verb === "task") {
  try { process.exitCode = await task(rest[0], rest.slice(1)); }
  catch (err: any) { console.error(err.code === "EEXIST" ? "Another agent was first. Run fabric task list." : err.message); process.exitCode = 3; }
} else if (verb === "open") {
  const from = rest[0] ?? (["/", homedir()].includes(process.cwd()) ? usualFolder() : process.cwd());
  const already = await openWindow(Number(opt.port));
  if (!existsSync(from)) usage(`No folder ${from}`);
  if (already) {
    console.log(`Open ${already}`);
    console.error("Fabric was already open. To work in another folder, choose it on the page.");
    if (!opt["no-browser"]) openBrowser(already);
  } else try {
    const app = await openWorkspace(findProject(from) ?? realpathSync(from), Number(opt.port));
    console.log(`Open ${app.url}`);
    console.error("Press Ctrl+C to stop.");
    if (!opt["no-browser"]) openBrowser(app.url);
    for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { app.close(); process.exit(0); });
  } catch (err: any) { console.error(err.message); process.exitCode = 3; }
} else if (verb === "passport") {
  // Write the site's passport (agent-facts.json) from capsules; untrusted ones are listed, not scored.
  if (!opt.site || !opt.url) usage("--site and --url are required");
  const site = opt.site!.replace(/\/?$/, "/");
  const manifest = JSON.parse(readFileSync(site + "agent-manifest.json", "utf8"));
  const network = JSON.parse(readFileSync(site + manifest.networks[0].hocon, "utf8"));
  const capsules = rest.map((f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } });
  const passport = await buildPassport({ manifest, network, siteUrl: opt.url!.replace(/\/?$/, "/"), capsules });
  const v = validatePassport(passport);
  if (!v.ok) { console.error("The passport does not meet the AgentFacts schema:", v.errors.join("; ")); process.exit(1); }
  const out = opt.out ?? site + "agent-facts.json";
  writeFileSync(out, JSON.stringify(passport, null, 2) + "\n");
  for (const s of passport.fabric.scores) console.log(`${s.task} on ${s.model}: ${s.passed} pass, ${s.failed} fail, ${s.cannot_check} cannot check`);
  for (const e of passport.fabric.excluded) console.log(`left out ${e.capsule.slice(0, 19)}: ${e.reason}`);
  console.log(`Wrote ${out}`);
} else {
  usage(verb ? `Unknown command ${verb}` : "Give a command");
}
