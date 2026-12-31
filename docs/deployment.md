# Deployment and Open Agentic Web conformance

**Status: deployed on 2026-12-28 to Cloudflare Pages**, by direct upload of the folders that
`scripts/host-sites.mjs` prepares:

- Main site: https://fabric-kestrel.pages.dev/
- Partner site: https://ostrava-belts.pages.dev/

"Verified on the hosted sites" below says what was checked there. The other results come from
this machine: the two simulated machines (`scripts/vm.sh`, the spec repository's own static
server in Docker) and `pnpm check`. Vite's dev and preview servers (which send CORS on every
file) are not used for any of it.

## The official application

| | Main site: the submission | Partner site |
| --- | --- | --- |
| Source | `apps/web` | `apps/partner` |
| What it is | The FABRIC application, which is also the agent site **Kestrel Parts** | **Ostrava Belts**, an independent agent site. It is not part of FABRIC. |
| Deployment root | The contents of `apps/web/dist/` after `pnpm build`, served at the **root of an origin** (the built page loads `/assets/...`, so a subpath does not work as built) | The contents of `apps/partner/` after `pnpm build` (which writes its `runtime/` copy), at the root of **another host name** |
| Public manifest | `<main site>/agent-manifest.json` | `<partner site>/agent-manifest.json` |
| Networks | `fabric_bench.network.json`, `fabric_desk.network.json`, `kestrel_{finance,legal,research}.network.json` | `ostrava_belts.network.json` |
| Browser runtime | `<main site>/runtime/` (copied from `vendor/agentic-web/runtime/`) | `<partner site>/runtime/` (same copy) |
| User interface | `<main site>/` (`index.html`, React) | `<partner site>/` (`index.html`) |
| URL | https://fabric-kestrel.pages.dev/ (local: `http://127.0.0.1:4173/`) | https://ostrava-belts.pages.dev/ (local: `http://localhost:4174/`) |

The two sites need different host names, not only different ports: on loopback hosts the
runtime keeps the visitor's key in a host cookie, which any site on that host name can read.

## Public files

| File | Role | Read by other origins |
| --- | --- | --- |
| `agent-manifest.json` (main) | The site's public index of networks (spec §3.3): names `fabric_bench`, `fabric_desk` and the team's three `kestrel_*` networks, the model router, `allowed_peers`, `peer_policy`, and the site actions module | Yes: CORS required |
| `fabric_bench.network.json`, `fabric_desk.network.json`, `kestrel_*.network.json` | The network definitions the manifest names | Yes: CORS required |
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

`node scripts/host-sites.mjs` writes these settings as a `_headers` file in each folder it
prepares (checklist below). Cloudflare Pages adds `Access-Control-Allow-Origin: *` to every
file by default, so the file first takes it off (`! Access-Control-Allow-Origin` on `/*`) and
then allows only the public agent files. Netlify reads `_headers` too, but I cannot confirm
that it accepts the `!` line; Netlify does not add the header by default.

## Which host

Compared on 2026-12-28 from each host's documentation, plus the headers that one or two
public sites on each host really send. Free plans only.

| | Cloudflare Pages | Vercel Hobby | Netlify Free | GitHub Pages |
| --- | --- | --- | --- | --- |
| Custom headers (worker CSP) | Yes, `_headers` | Yes, `vercel.json` | Yes, `_headers` | **No** |
| Two host names at an origin root | Yes | Yes | Yes | One per account; project sites get a subpath |
| CORS only on the public files | Yes, tested locally | Sent on every static file by default; removal not checked | Yes | No: on every file |
| What stops a free site | Static requests are free and unlimited | 100 GB or 1,000,000 requests a month, then paused | 300 credits a month for all sites; a deploy costs 15 | Not checked |
| Missing file | `index.html` with 200, unless there is a `404.html` | 404 | 404 | 404 |
| `x.html` | Redirects to `x` (308) | Served | Served | Served |

**Chosen: Cloudflare Pages**, by direct upload of the two folders (no Git link, so the
repository's SHA-256 object format does not matter). Its two quirks are covered: the
prepared folders carry a `404.html`, and the partner's bridge works through the redirect.
Vercel Hobby is the second choice; its terms allow personal or non-commercial use only.

Sources: Cloudflare Pages [serving](https://developers.cloudflare.com/pages/configuration/serving-pages/),
[headers](https://developers.cloudflare.com/pages/configuration/headers/),
[limits](https://developers.cloudflare.com/pages/platform/limits/),
[pricing](https://developers.cloudflare.com/pages/functions/pricing/) and
[direct upload](https://developers.cloudflare.com/pages/get-started/direct-upload/);
Vercel [Hobby](https://vercel.com/docs/plans/hobby) and [terms](https://vercel.com/legal/terms);
Netlify [credits](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/billing-faq-for-credit-based-plans/);
GitHub Pages [headers](https://github.com/orgs/community/discussions/54257).

## Model calls the site pays for

**Status: published on 2026-12-28 on the main site.** The partner site, opened on its own, still
asks for a key; called from the main site, it runs on the model the main site pays for.

`scripts/host-sites.mjs` prepares the main site to pay for its visitors' model calls (spec
section 4, "Default inference"), so a judge needs no key and no account:

- `apps/web/model-service.js` becomes the `_worker.js` of the Pages project, and
  `_routes.json` runs it only for `/api/*`. Everything else stays a static file.
- The manifest gets `publisher_funded: true` and `base_url: https://MAIN/api/v1`. `byok_router`
  does not change: a visitor's own key goes there or to the provider they pick, never to this service.
- The networks' model becomes `@cf/openai/gpt-oss-20b`. In the repository they keep their model,
  so a local copy works with your own key and no Cloudflare account.
- `wrangler.json`, next to the two folders and not published, gives the service its Workers AI
  binding. There is no key or secret to store.

Its limits: only requests from the site's own page or with no `Origin`, two models (the second
is for repairs), 32,000 bytes a request, 2,048 output tokens, and 100 calls a day for
each visitor (an exam takes about 3). The visitor's IP address, or an IPv6 network, is the key
of that counter in Cloudflare's cache for up to a day. The counter is per data center and not
atomic, so it stops casual overuse, not an attack. The hard limit is the account's: on the
Workers Free plan, Workers AI [stops at 10,000 neurons a day](https://developers.cloudflare.com/workers-ai/platform/pricing/).
**On the Paid plan it charges beyond that.** The account is on the Free plan, as its owner
confirmed on 2026-12-28; check it again before any change of plan. When a limit
is reached, the chat shows why and says how to go on with your own key.

Measured on 2026-12-28, with this service in Node on this computer and the real model: 15 passes
in 15 runs (5 exams, 3 times), 48 calls, 597 neurons, so about 250 exams a day. In a browser with
no key: the chat, the partner call after consent, *Run and verify* on both engines, a capsule
re-run, and a repair on the second model; no request carried an `Authorization` header. The
official checker passed with a real model reply. The same checks on the published site are in
"Verified on the hosted sites".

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
| main `/agent-manifest.json`, `/fabric_bench.network.json`, `/fabric_desk.network.json`, `/kestrel_*.network.json` | 200 | `application/json` | `*` |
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
2. Prepare the two folders. This builds, puts the partner's real address in the copies
   (`agent-manifest.json`, `fabric_bench.network.json`, `site-actions.js`), rebuilds the
   passport for the hosted address, and adds `_headers` and `404.html`. The sources keep the
   local address, so the local demonstration still works. Nothing is published.

   ```bash
   node scripts/host-sites.mjs --web https://MAIN --partner https://PARTNER
   ```

3. The partner's address is part of the network, so its digest changes and the runs made on
   the local network no longer count: the passport says "No scores yet". To publish scores,
   publish once (step 4), run the exams on the prepared network with the model the site pays
   for, then repeat step 2 with the new capsules at the end
   (`bench/results/<time>/capsules/*.json`) and publish again. With `--models gemini` the
   same command uses your own key and can run before publishing:

   ```bash
   FABRIC_SITE_DIR=.cache/hosting/web FABRIC_SITE_URL=https://MAIN/ node bench/src/run.ts --models site --repeats 1
   ```

4. Upload `.cache/hosting/web/` to the main host and `.cache/hosting/partner/` to the
   partner host. With Wrangler logged in, the main site from `.cache/hosting`, so that Wrangler
   reads `wrangler.json`: `npx wrangler pages deploy --branch main`. The partner from a folder
   outside the repository: `npx wrangler pages deploy <folder> --project-name <name> --branch main`. The projects were
   created once with `wrangler pages project create <name> --production-branch main --force`:
   without `--force`, Wrangler 4.177.0 uses Workers instead of a `pages.dev` project.

After hosting (replace `MAIN` and `PARTNER`):

```bash
for f in agent-manifest.json fabric_bench.network.json fabric_desk.network.json kestrel_finance.network.json kestrel_legal.network.json kestrel_research.network.json agent-facts.json site-actions.js runtime/sandbox-worker.js; do curl -sI -H "Origin: https://example.org" "https://MAIN/$f" | grep -iE "^HTTP|^content-type|^access-control-allow-origin|^content-security-policy"; done
```

```bash
for f in agent-manifest.json ostrava_belts.network.json bridge/action-bridge.html runtime/sandbox-worker.js; do curl -sIL -H "Origin: https://example.org" "https://PARTNER/$f" | grep -iE "^HTTP|^content-type|^access-control-allow-origin|^content-security-policy|^x-frame-options"; done
```

Expected: 200 everywhere (on Cloudflare Pages the bridge page answers 308, then 200); CORS `*` only on the manifests, network files and
`agent-facts.json`; the worker CSP on `sandbox-worker.js`; no `X-Frame-Options` on the
bridge. Then run the official checker on each hosted site, without `--local-site`:

```bash
git -C .cache/agentic-web checkout --detach 2775370b561495317472a1edaf879d1dbf28f353 && (cd .cache/agentic-web && node conformance/check_site.mjs https://MAIN/ && node conformance/check_site.mjs https://PARTNER/)
```

Then open the main site in a clean browser, with no key, ask about LM-330, allow the consent
card, and check that the answer names Ostrava Belts' lead time.

## Verified on the hosted sites

On 2026-12-28, over HTTPS:

- The official checker (`2775370b5614`, without `--local-site`): **PASS** on both sites, with
  no HTTPS warning. On the main site it also sent one real model request with no key, and the
  model answered. On the partner it skipped that request, because no key was set.
- Every published file read is byte for byte the prepared one (48 on the main site, 49 on the
  partner). CORS is only on the public agent files, the worker has its CSP, a missing file
  answers 404, and nothing blocks framing the bridge.
- In a browser with no key and the real model, on the main site: the chat, the partner's lead time
  after consent, *Run and verify* on both engines, a capsule re-run, and a repair on the second
  model. Every model call went to the site's own service, with no `Authorization` header.
- The model service refuses another origin, another model, a long request and bad JSON, and it
  stopped one IPv4 address at 100 calls while an IPv6 address still got answers. What happens when
  the account's daily allowance runs out was tested only with a simulated reply.
- The three browser scripts of `e2e/`, before the model service was added, with the hosted
  addresses in place of the local ones, a scripted model and a fake key: `capsule` and `exec` pass. In `link`, every check made in the
  browser passes: consent before the partner is contacted, the key sent only to the model
  provider, the partner's action through its bridge, and a partner that cannot read the key.
  Its checks of the servers' request logs and of loopback cookies apply only to the simulated
  machines, so they were not run here.

On 2026-12-29, after publishing `a655181` on the main site (the partner's files did not change):

- The official checker, same version: **PASS** on both sites, again with one real model answer on the
  main site and that request skipped on the partner.
- Every published file read is byte for byte the prepared one (49 on the main site, 50 on the
  partner).
- In a browser with no key and the real model: *Run and verify* ran E2, version 2, on both networks,
  and each run used the network that was picked. A capsule of version 2 was re-run and agreed with
  its author. The capsule of version 1 says CANNOT CHECK.
- The passport's scores are of `@cf/openai/gpt-oss-20b`, from Node with the bench: 3 passes in 3
  runs of E2, version 2, through the published model service, and 1 pass in 1 run of each of the
  other four exams, from 2026-12-28.

## Still open

1. Changes to the sites need a new prepare and upload: hosting is not linked to Git. A change
   to `fabric_bench.network.json` also needs new exam runs (checklist step 3).


## Optional per-visitor D1 quota

Use a dedicated preview project first. Initialize a separate D1 database named fabric-quota with
scripts/quota.sql. Set FABRIC_REQUIRE_QUOTA=1 and FABRIC_QUOTA_DB_ID to that database UUID
in the build environment when running scripts/host-sites.mjs. Check the generated wrangler.json
for QUOTA and REQUIRE_QUOTA before each upload. Configure QUOTA_SECRET as a private Pages secret
in the target environment using independent random material. Do not place it in the static bundle.
Keep the same secret throughout a UTC day. Changing it resets visitor counters.

One conditional SQLite upsert reserves each model call, including failed attempts. The visitor
identifier is a daily HMAC of the IP or IPv6 /64. Only day, identifier and count are stored.
Older days are purged probabilistically on active requests. Idle databases retain rows until
cleanup. Shared networks share quota. This is not authentication or a global spending cap.
With the quota flag, binding or secret present, incomplete configuration returns 503 before AI.
With all three absent the pre-existing cache mode remains enabled. Verify in preview with a
test binding before production. Confirm 503 for missing configuration and 429 after 100 calls
using a simulated AI binding. Do not spend real AI quota on load tests.

## WEB-LM330 permissions

Only the browser workbench exercise uses this policy. The default is interactive. The next run
can instead block the partner or preapprove the exact displayed request once for 60 seconds.
A grant is in memory, bound to one engine and one full partner URL. Revocation prevents unused
contact or invocation. It cannot recall an already transmitted request. The signed log records
mode and decision. No authorization extends to other runs, assistant chat, model costs or the
partner's internal actions. The browser is not a trusted server-side enforcement boundary.
