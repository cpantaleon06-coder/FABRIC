# Discovery

Discovery finds agent sites and says what Fabric can check on each one. It lives in
`packages/exec/src/discovery.ts`; the site's *Find agents* tool and `pnpm discover` only call it.

## What it reads

For a site URL, `probeSite()` reads three public files at the site base (the directory of the
listed page), and nothing else:

- `agent-manifest.json`, through `inspectArtifact()`: the same inspection *Run and verify*
  uses, so a site found here can be opened there without a second set of rules. A malformed
  manifest or network is reported with its problems, not as a failed probe. Networks are
  parsed and validated by the official runtime's own `hocon.js` and `kernel.js`, unchanged,
  with the site's `links.json` merged first, as the runtime's engine does.
- `links.json`, when published.
- `agent-facts.json`, the passport. It is checked against the NANDA AgentFacts schema. If it
  has a `fabric` block, its scores are shown as *author says*, and each published exam is
  matched against Fabric's exams by digest (id, version and prompt):
  - *same as Fabric*: Fabric's fixed code grades this exam, so the site's capsules can be
    imported and re-graded here;
  - *another version*: same id, different digest;
  - *unknown to Fabric*: Fabric has no code for it.

Discovery never runs what a site serves. Another site's actions module is usually not
readable from this origin; the inspection records that instead of failing. Only *Run and
verify* runs code, and only this site's own actions module, through the runtime the visitor
picks.

There is no ranking and no overall score. A probe states facts: what was read, what is valid,
whom the network calls, what its passport says and which exams Fabric can grade.

## Consent

Every file Fabric reads from another origin goes through one `OriginGate` per page. It asks
the visitor once per origin, by name, and remembers the answer for the page's life. Requests
carry no cookies and no referrer, and never a key or chat text. Automatic redirects are blocked.
Use the final site address so its origin can be approved directly. A declined origin is not
contacted; the probe reports it as declined. *Run and verify* uses the same gate. Partner
agents keep the official runtime's own consent card.

*Check all listed sites* asks once for the origins named in the list. Any other origin a
manifest points to still asks on its own.

## The public list

`SITE_LIST_URL` is the challenge's list of agentic websites
(`docs/agentic_websites.md` in the official repository). `parseSiteList()` reads its table.

`pnpm discover` probes every listed site from Node and writes
`tests/bench/results/discover-<time>/discovery.md` and `probes.json`. Node applies no CORS, so a
browser may still be refused files that Node could read.

## Publishing what discovery reads

To make a site's exams checkable by others, publish `agent-facts.json` at the site base with
`pnpm capsule passport`. The `fabric.exams` block lists each exam the scores use, with its
digest.
