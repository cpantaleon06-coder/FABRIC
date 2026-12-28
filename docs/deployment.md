# Deployment and Open Agentic Web conformance

**Status: not deployed.** No production URL exists yet, so production conformance is
**unverified**. Everything below that says "verified" was run on this machine: on the two
simulated machines (`scripts/vm.sh`, the spec repository's own static server in Docker) and
with `pnpm check`. Neither is proof of a production deployment, and Vite's dev and preview
servers (which send CORS on every file) are not used for any of it.

## The official application

| | Main site: the submission | Partner site |
| --- | --- | --- |
| Source | `apps/web` | `apps/partner` |
| What it is | The FABRIC application, which is also the agent site **Kestrel Parts** | **Ostrava Belts**, an independent agent site. It is not part of FABRIC. |
| Deployment root | The contents of `apps/web/dist/` after `pnpm build`, served at the **root of an origin** (the built page loads `/assets/...`, so a subpath does not work as built) | The contents of `apps/partner/` after `pnpm build` (which writes its `runtime/` copy), at the root of **another host name** |
| Public manifest | `<main site>/agent-manifest.json` | `<partner site>/agent-manifest.json` |
| Networks | `fabric_bench.network.json`, `fabric_desk.network.json` | `ostrava_belts.network.json` |
| Browser runtime | `<main site>/runtime/` (copied from `vendor/agentic-web/runtime/`) | `<partner site>/runtime/` (same copy) |
| User interface | `<main site>/` (`index.html`, React) | `<partner site>/` (`index.html`) |
| URL now | Local only: `http://127.0.0.1:4173/` | Local only: `http://localhost:4174/` |

The two sites need different host names, not only different ports: on loopback hosts the
runtime keeps the visitor's key in a host cookie, which any site on that host name can read.

## Public files

| File | Role | Read by other origins |
| --- | --- | --- |
| `agent-manifest.json` (main) | The site's public index of networks (spec §3.3): names `fabric_bench` and `fabric_desk`, the model router, `allowed_peers`, `peer_policy`, and the site actions module | Yes: CORS required |
| `fabric_bench.network.json`, `fabric_desk.network.json` | The network definitions the manifest names | Yes: CORS required |
| `site-actions.js` (main) | The site's actions module (`actions.module`), loaded by the page's own runtime | No: no CORS |
| `agent-facts.json` (main) | FABRIC's passport, in NANDA AgentFacts fields: who the agent is and one score per model and exam. An extra discovery file, **not part of the spec** and not a replacement for the manifest | By FABRIC's Discovery on other pages: see the host settings |
| `runtime/**` | The official browser runtime: `index.js`, `engine.js`, `runner.js`, `sandbox-worker.js`, `generated/agent-runner.bundle.js` and the files they import | No: same origin only. `sandbox-worker.js` gets its own CSP |
| `agent-manifest.json` (partner) | Ostrava Belts' manifest: the `ostrava_belts` network and its actions | Yes: CORS required |
| `ostrava_belts.network.json` | The partner's network, which the main site calls | Yes: CORS required |
| `bridge/action-bridge.html`, `bridge/bridge-actions.js` | The partner's action bridge, loaded by the main site in a hidden frame on the partner's origin | Framed, not fetched: no CORS, and nothing may block framing |
| `bridge/agent-manifest.json` | The bridge's own settings (which network and actions module the bridge serves). **Not a site manifest** and not the submission's manifest | No |

Neither site publishes `links.json`, `agent-mcp.json` or `.well-known` files.

## Host settings

From "Static hosting" in the spec repository's `skills/agentify-website/references/bundle_and_hosting.md`,
at the pinned commit:

1. HTTPS on both sites.
2. `Access-Control-Allow-Origin: *` on `agent-manifest.json` and each `*.network.json`, and
   on nothing else that the spec does not list. Business files (`site-actions.js`, the
   page, the runtime) get no CORS header.
3. `runtime/sandbox-worker.js` with
   `Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'`.
4. No `X-Frame-Options` and no `frame-ancestors` on the partner's `bridge/`.
5. If the main site sends a page CSP: allow the model router
   (`https://generativelanguage.googleapis.com`) in `connect-src`, and the partner's origin
   in `connect-src` and `frame-src`.
6. FABRIC's own choice, outside the spec: `Access-Control-Allow-Origin: *` on
   `agent-facts.json`, so another page's FABRIC Discovery can read the passport. It is
   public, holds no secret and takes no input. Without it, other pages report the passport
   as unreadable; the site still passes the checker.

A Netlify-style `_headers` file for the main site would be:

```text
/agent-manifest.json
  Access-Control-Allow-Origin: *
/fabric_bench.network.json
  Access-Control-Allow-Origin: *
/fabric_desk.network.json
  Access-Control-Allow-Origin: *
/agent-facts.json
  Access-Control-Allow-Origin: *
/runtime/sandbox-worker.js
  Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'
```

and for the partner:

```text
/agent-manifest.json
  Access-Control-Allow-Origin: *
/ostrava_belts.network.json
  Access-Control-Allow-Origin: *
/runtime/sandbox-worker.js
  Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'
```

No host is chosen yet, so neither file is in the repository.

## What is verified, and where

Spec: **MVP Profile 0.3** (18 November 2026), with the checker at agentic-web commit
`2775370b5614`, the same commit as the vendored runtime. The spec text and
`conformance/check_site.mjs` are unchanged between that commit and upstream `main` as read
on 2026-12-28 (`a5efcf5`). I cannot confirm the first day of the submission period, so
this pin is "the version current when the runtime was copied", not a date read from the
challenge rules.

Official checker (`pnpm check`, and `--json` against the simulated machines), both sites:
**PASS**, 25 checks pass, 2 informational, 1 warning.

- Passing: manifest read, CORS, network list, router, peer policy; network read, CORS,
  parse, data only, agents, front agent, instructions, references, partner URLs, grounded
  capability, private context, coded tools; no key in public files; the reference runtime's
  run; the page runs the network, calls a grounded capability, asks before contacting a
  partner, and sends the key only to the model router. Both main-site networks are checked.
- Warning `site.https`: the local sites use HTTP.
- Informational `page.model`: no real model was called (no key is used in checks), so the
  checker did not confirm that a real model accepts the page's requests.
- Informational `page.asks`: neither site has an action marked irreversible.
- `network.peers` passes under the checker's local relaxation: the partner URL is
  `http://localhost:4174/ostrava_belts`. On a hosted site it must be HTTPS.

HTTP, on the simulated machines, with an `Origin` header from another site:

| Path | Status | Type | CORS |
| --- | --- | --- | --- |
| main `/agent-manifest.json`, `/fabric_bench.network.json`, `/fabric_desk.network.json` | 200 | `application/json` | `*` |
| main `/agent-facts.json` | 200 | `application/json` | none (the spec's server does not add it) |
| main `/`, `/site-actions.js`, `/runtime/index.js`, `engine.js`, `runner.js`, `generated/agent-runner.bundle.js` | 200 | `text/html`, `text/javascript` | none |
| main and partner `/runtime/sandbox-worker.js` | 200 | `text/javascript` | none; CSP as above |
| main `/links.json` | 404 | | (not published) |
| partner `/agent-manifest.json`, `/ostrava_belts.network.json` | 200 | `application/json` | `*` |
| partner `/bridge/action-bridge.html`, `/bridge/bridge-actions.js`, `/bridge/agent-manifest.json` | 200 | `text/html`, `text/javascript`, `application/json` | none, no framing block |

No credentials on public reads: the runtime fetches manifests, networks and `links.json`
with `credentials: "omit"`, and FABRIC's own reads of other origins go through `OriginGate`
(`credentials: "omit"`, `referrerPolicy: "no-referrer"`). `e2e/link.e2e.mjs` reads both
machines' request logs and checks that neither received an `Authorization` header or the
key cookie, that the partner is contacted only after consent, and that the partner never
sees the chat or the main site's instructions.

## Deployment checklist

Before hosting:

1. Choose the two hosts (two different host names, HTTPS). The main site at an origin root.
2. Replace the partner's local address `http://localhost:4174` with its HTTPS origin in:
   `apps/web/public/agent-manifest.json` (`allowed_peers`),
   `apps/web/public/fabric_bench.network.json` (the tool and `link_labels`),
   `apps/web/public/site-actions.js` (`supplier_page`).
3. Regenerate the passport with the hosted URL:
   `pnpm capsule passport --site apps/web/public --url https://<main>/ bench/results/<time>/capsules/*.json`.
4. `pnpm build`, then upload `apps/web/dist/` to the main host and `apps/partner/` to the
   partner host, each with the header file above.

After hosting (replace `MAIN` and `PARTNER`):

```bash
for f in agent-manifest.json fabric_bench.network.json fabric_desk.network.json agent-facts.json site-actions.js runtime/sandbox-worker.js; do curl -sI -H "Origin: https://example.org" "https://MAIN/$f" | grep -iE "^HTTP|^content-type|^access-control-allow-origin|^content-security-policy"; done
```

```bash
for f in agent-manifest.json ostrava_belts.network.json bridge/action-bridge.html runtime/sandbox-worker.js; do curl -sI -H "Origin: https://example.org" "https://PARTNER/$f" | grep -iE "^HTTP|^content-type|^access-control-allow-origin|^content-security-policy|^x-frame-options"; done
```

Expected: 200 everywhere; CORS `*` only on the manifests, network files and
`agent-facts.json`; the worker CSP on `sandbox-worker.js`; no `X-Frame-Options` on the
bridge. Then run the official checker on each hosted site, without `--local-site`:

```bash
git -C .cache/agentic-web checkout --detach 2775370b561495317472a1edaf879d1dbf28f353 && (cd .cache/agentic-web && node conformance/check_site.mjs https://MAIN/ && node conformance/check_site.mjs https://PARTNER/)
```

Then open the main site in a clean browser, add a key, ask about LM-330, allow the consent
card, and check that the answer names Ostrava Belts' lead time.

## Remaining blockers

1. No host chosen and nothing deployed (needs your approval).
2. The partner's local address in three files (checklist step 2).
3. The passport's URLs point to `http://127.0.0.1:4173/` (checklist step 3).
4. HTTPS and the header files on the chosen hosts.
5. Production checker and browser runs, after hosting: until then, production conformance
   is unverified.
6. If the chosen host serves the site under a subpath (for example a GitHub Pages project
   site), the built page's `/assets/` paths break; the build would need a relative base.
