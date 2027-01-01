// Prepare both sites for a static host: two folders to upload, nothing is published.
//
//   node scripts/site/host-sites.mjs --web https://MAIN --partner https://PARTNER [CAPSULE...]
//
// Copies the built main site and the partner to .cache/hosting/web and .cache/hosting/partner,
// puts the partner's real address where the repo has the local one, and adds the installer
// (scripts/build/pack-cli.mjs) to the main one, the _headers file (docs/operate/deployment.md, "Host settings") and a 404 page. The passport is rebuilt for the hosted
// address from the given capsules. The main site also gets its model service
// (apps/web/model-service.js), its address in the manifest and its model in the networks, so a
// visitor needs no key there. The partner's address is part of the network, so a capsule
// counts only if it ran on this very network; without any, the passport publishes no score.
import { execFileSync } from "node:child_process";
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { networkDigest } from "../../packages/core/src/index.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LOCAL_PARTNER = "http://localhost:4174";
const LOCAL_WEB = "http://127.0.0.1:4173";
// The files that name the partner (docs/operate/deployment.md, checklist).
const WITH_PARTNER = ["agent-manifest.json", "fabric_bench.network.json", "site-actions.js"];
const MODEL = "@cf/openai/gpt-oss-20b"; // the model the hosted main site pays for; model-service.js must allow it
const WORKER = "/runtime/sandbox-worker.js\n  Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'\n";
const NOT_FOUND = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Not found</title></head><body><h1>Not found</h1><p><a href="/">Home</a></p></body></html>\n';

// A site's origin: HTTPS (HTTP only on this computer, to try the folders), and no path.
export function siteOrigin(value) {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error(`${value} must use https.`);
  if (url.pathname !== "/" || url.search || url.hash || url.username) throw new Error(`${value} must be an origin, with no path: the page loads /assets/ from the root.`);
  return url.origin;
}

// Cloudflare Pages sends CORS on every file: take it off, then allow only the public agent files.
export const headersFile = (cors) => "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n  ! Access-Control-Allow-Origin\n" + cors.map((f) => `/${f}\n  Access-Control-Allow-Origin: *\n`).join("") + WORKER;

const networks = (dir) => readdirSync(dir).filter((f) => f.endsWith(".network.json"));

export async function prepare({ web, partner, dist, partnerDir, out, capsules = [] }) {
  const [webOrigin, partnerOrigin] = [siteOrigin(web), siteOrigin(partner)];
  // Cookies ignore the port, so a shared host name would let one site read the other's.
  if (new URL(webOrigin).hostname === new URL(partnerOrigin).hostname) throw new Error("The two sites need different host names.");
  const [webOut, partnerOut] = [path.join(out, "web"), path.join(out, "partner")];
  rmSync(out, { recursive: true, force: true });
  cpSync(dist, webOut, { recursive: true });
  cpSync(partnerDir, partnerOut, { recursive: true });

  for (const f of WITH_PARTNER) {
    const file = path.join(webOut, f);
    const text = readFileSync(file, "utf8");
    if (!text.includes(LOCAL_PARTNER)) throw new Error(`${f} does not name ${LOCAL_PARTNER}: was it built from this repo?`);
    writeFileSync(file, text.replaceAll(LOCAL_PARTNER, partnerOrigin));
  }

  const edit = (f, change) => {
    const file = path.join(webOut, f);
    const json = JSON.parse(readFileSync(file, "utf8"));
    change(json);
    writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
  };
  // A visitor's own key still goes to byok_router, never to this service (spec section 4).
  edit("agent-manifest.json", (m) => Object.assign(m.llm_router, { base_url: `${webOrigin}/api/v1`, publisher_funded: true }));
  for (const f of networks(webOut)) edit(f, (n) => { n.llm_config.model_name = MODEL; });
  cpSync(path.join(ROOT, "apps/web/model-service.js"), path.join(webOut, "_worker.js"));
  writeFileSync(path.join(webOut, "_routes.json"), JSON.stringify({ version: 1, include: ["/api/*"], exclude: [] }) + "\n");
  // Read by Wrangler from this folder and not published: it gives the service its model binding.
  const db = process.env.FABRIC_QUOTA_DB_ID;
  if (db && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(db)) throw new Error("Invalid FABRIC_QUOTA_DB_ID");
  if (process.env.FABRIC_REQUIRE_QUOTA === "1" && !db) throw new Error("Missing FABRIC_QUOTA_DB_ID");
  const quota = db ? {d1_databases:[{binding:"QUOTA", database_id:db, database_name:"fabric-quota"}], vars:{REQUIRE_QUOTA:"1"}} : {};
  writeFileSync(path.join(out, "wrangler.json"), JSON.stringify({ name: new URL(webOrigin).hostname.split(".")[0], pages_build_output_dir: "./web", compatibility_date: "2026-12-01", ai: { binding: "AI" }, ...quota }, null, 2) + "\n");

  const network = JSON.parse(readFileSync(path.join(webOut, "fabric_bench.network.json"), "utf8"));
  const digest = await networkDigest(network);
  const ran = capsules.filter((f) => JSON.parse(readFileSync(f, "utf8")).setup?.network_digest === digest);
  execFileSync(process.execPath, [path.join(ROOT, "packages/cli/src/cli.ts"), "passport", "--site", webOut, "--url", webOrigin, ...ran], { stdio: ["ignore", "ignore", "inherit"] });

  writeFileSync(path.join(webOut, "_headers"), headersFile(["agent-manifest.json", ...networks(webOut), "agent-facts.json"]));
  writeFileSync(path.join(partnerOut, "_headers"), headersFile(["agent-manifest.json", ...networks(partnerOut)]));
  for (const dir of [webOut, partnerOut]) writeFileSync(path.join(dir, "404.html"), NOT_FOUND); // Cloudflare Pages answers a missing file with index.html otherwise

  // No published file may still name an address of this computer, unless it was asked for.
  const stale = [LOCAL_PARTNER, LOCAL_WEB].filter((o) => ![webOrigin, partnerOrigin].includes(o));
  for (const dir of [webOut, partnerOut]) {
    for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (!e.isFile()) continue;
      const file = path.join(e.parentPath, e.name);
      const found = stale.find((o) => readFileSync(file, "utf8").includes(o));
      if (found) throw new Error(`${path.relative(out, file)} still names ${found}.`);
    }
  }
  return { webOut, partnerOut, used: ran.length, skipped: capsules.length - ran.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { web: { type: "string" }, partner: { type: "string" } } });
    if (!values.web || !values.partner) throw new Error("Usage: node scripts/site/host-sites.mjs --web https://MAIN --partner https://PARTNER [CAPSULE...]");
    execFileSync(process.execPath, ["scripts/build/pack-cli.mjs"], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] }); // builds the site too
    const r = await prepare({ ...values, dist: path.join(ROOT, "apps/web/dist"), partnerDir: path.join(ROOT, "apps/partner"), out: path.join(ROOT, ".cache/hosting"), capsules: positionals });
    const { version } = JSON.parse(readFileSync(path.join(ROOT, "packages/core/package.json"), "utf8"));
    cpSync(path.join(ROOT, `dist/cli/fabric-cli-${version}.tgz`), path.join(r.webOut, "fabric-cli.tgz")); // the page offers it (Landing.tsx)
    writeFileSync(path.join(r.webOut, "install.sh"), readFileSync(path.join(ROOT, "apps/web/install.sh"), "utf8").replace("__SITE__", siteOrigin(values.web)));
    console.log(`Main site: ${r.webOut}\nPartner:   ${r.partnerOut}\nPassport:  ${r.used} capsules used, ${r.skipped} left out (they ran on another version of the network)\nNothing was published.`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
