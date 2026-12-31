# Performance of the execution engine

What `@fabric/exec` costs, what was changed on 2026-12-28 to reduce it, and what is left.
Measured with `pnpm perf` (`tests/bench/src/perf.ts`) against commit `370c95e`.

## How it is measured

- **Same work, same computer.** Each workload runs on the earlier code and on this one side by
  side, each in its own process, twice. Node 22.23.4, Linux, 12 threads.
- **No model and no network.** The site's files are Fabric's real ones; the site, the model and
  the verifiers are scripted, with fixed delays where the table says so. The numbers are Fabric's
  own cost. In real use the model takes most of the time, and nothing here makes it faster.
- **Noise.** The earlier code measured against itself differs by up to about 10 % in the median.
  Smaller differences than that show nothing.
- **Not measured:** speed in a browser, and with a real model.

## Where the time went

One small run on `fabric-direct`, no delays, median in ms (earlier → now):

| Stage | ms | Requests | Hashes |
| --- | --- | --- | --- |
| Inspection | 0.85 → 0.34 | 5 | 5 → 0 |
| Compatibility | 0.01 | 0 | 0 |
| Envelope | 0.04 → 0.03 | 0 | 0 |
| Runtime preparation | 0.01 | 0 | 0 |
| Execution (2 model calls, 1 action) | 0.68 → 0.63 | 3 | 7 |
| Event logging (3 events) | 0.18 → 0.16 | 0 | 3 |
| Verification | 0.45 → 0.28 | 0 | 10 |
| Receipt | 0.21 → 0.17 | 0 | 2 |

Bottlenecks, largest first:

1. **Waiting in line.** Validators, oracles and cited sources ran one after another.
2. **Round trips.** An inspection waits for the manifest, then for the files it names. The
   official runtime's adapter inspects three times per run, to detect a change.
3. **Unlimited reads.** A cited source of 64 MB was loaded whole to be hashed.
4. **Repeated work.** The same unchanged files were parsed, validated and hashed every time.
5. **Hashing.** One SHA-256 takes about 20 µs in WebCrypto whatever the event's size, against
   about 5 µs to serialize an event and 1 µs to copy its data.

## Results

| Workload | Median ms | p95 ms | Runs/s | CPU ms/run | Peak MB |
| --- | --- | --- | --- | --- | --- |
| Small run, no delays | 2.86 → 2.04 | 4.23 → 2.95 | 331 → 459 | 4.97 → 2.90 | 117 → 118 |
| Small run, site 20 ms away | 66.7 → 45.4 | 70.9 → 47.1 | 14.9 → 22.2 | 16.9 → 7.30 | 118 → 115 |
| Official runtime's adapter, site 20 ms away | 132 → 66.0 | 134 → 69.2 | 7.65 → 15.2 | 22.7 → 8.52 | 117 → 113 |
| Answer of 2 MB | 52.1 → 41.9 | 57.4 → 45.2 | 19.1 → 23.8 | 61.5 → 46.2 | 189 → 179 |
| 8 validators, 20 ms each | 168 → 44.6 | 171 → 46.7 | 5.96 → 22.4 | 17.5 → 6.44 | 113 → 111 |
| 8 oracles, 20 ms each | 168 → 44.2 | 170 → 46.7 | 5.95 → 22.5 | 17.4 → 5.89 | 112 → 113 |
| Inspect, first time | 0.96 → 1.07 | 1.55 → 1.80 | 944 → 876 | 2.07 → 1.79 | 118 → 120 |
| Inspect again, unchanged | 0.82 → 0.27 | 1.32 → 0.42 | 1123 → 3368 | 2.08 → 0.41 | 117 → 111 |
| Inspect again, site 20 ms away | 42.8 → 21.2 | 44.5 → 21.7 | 23.4 → 47.7 | 5.61 → 1.31 | 115 → 111 |
| 40 runs, 8 at a time (ms for all 40) | 416 → 283 | 452 → 297 | 95.8 → 142 | 4.93 → 3.27 | 133 → 119 |
| Failed run (provider answers 429) | 2.77 → 1.96 | 4.43 → 2.74 | 339 → 493 | 4.61 → 2.45 | 117 → 116 |
| Interrupted run (30 ms limit) | 35.7 → 33.9 | 39.9 → 35.6 | 27.9 → 29.3 | 12.2 → 5.20 | 113 → 111 |
| Answer citing a 64 MB source | 283 → 11.1 | 307 → 14.1 | 3.64 → 90.1 | 316 → 14.1 | 494 → 145 |
| Log 1000 events | 46.6 → 42.7 | 307 → 247 | 12.8 → 13.2 | 61.0 → 51.1 | 124 → 120 |
| Check 1000 events | 37.0 → 16.9 | 51.5 → 21.6 | 26.2 → 59.0 | 41.5 → 25.6 | 110 → 124 |

How to read it:

- Workloads after the first inspection of an artifact are **warm**, as a run is on the site after
  *Inspect*. A first inspection is not faster: it keeps a copy for later, and its difference here
  is within the noise. A first run still waits for the two round trips.
- **The 64 MB source is not the same work:** it is now recorded as answered and not inspected,
  with no content hash, where it used to be hashed. Sources up to 16 MB are hashed as before.
- **Logging events is not shown to be faster:** the difference is within the noise.
- **Requests are the same in number:** every file is still asked for each time. In a browser, a
  file it already has costs a conditional request with no body (checked in Chromium: `304`).
- Checking a long log uses about 14 MB more at its peak, for 32 events hashed together.
- A finished run keeps about 25 KB, most of it the inspected documents. A 2 MB answer is kept
  once, not once per copy in the claims, the result and the receipt. This did not change.

## What changed

- **Inspection cache** (`inspect.ts`). Up to 16 artifacts, 1 MB of text each. Every file is
  read again; the entry is used only when all of them are byte for byte the same, and callers get
  their own copy. The files known from last time are asked for together with the manifest.
- **Fresh reads.** Reads use `cache: "no-cache"`. Before, a site that lets browsers store its
  files for some minutes could change one, and the check before a run would read the stored copy
  and see no change.
- **Bounded parallel verification** (`validators.ts`, `provenance.ts`): four at a time, records
  in the given order, one deadline each, and one at a time for those naming the same `provider`.
- **Event log** (`evidence.ts`). Writing stays sequential. Checking hashes 32 events together.
  Canonical JSON and hexadecimal are written with less work and give the same bytes: receipts
  from the earlier code verify here, and receipts from here verify there.
- **Limits** (`limits.ts`): see `docs/design/exec.md`, "Limits".
- **Stage times.** `runLifecycle()` returns `timings`, to see where a real run spends its time.

Faults found while measuring, now fixed. Each has a test, except the last one:

- A run stopped on `fabric-direct` was reported `CANCELLED` while a site action was still
  running. It is now `OUTCOME_UNKNOWN`.
- What a turn did after its run was recorded could change the receipt, which then failed its own
  check.
- After a timeout, the official runtime could still ask for consent and then contact a partner
  for a run already closed. It is now declined.
- An answer that was exactly the word `timeout` was taken for a timeout.
- A verifier that never answered held the run forever.
- A cancel that arrived while the site's actions were loading was lost.
- `max_model_calls` was in the envelope and nothing applied it.
- Recording a human review read the cited sources without going through the site's consent gate.

## What is left

- **The official runtime** cannot be cancelled, limited in model calls or in the size of what it
  reads itself. Its adapter still inspects three times per run; removing one would remove a check.
- **Site actions run in the page.** One that never gives control back blocks everything, and no
  limit here can stop it. That needs a worker, which changes how actions run.
- **Memory** has no limit of its own: JavaScript offers no way to set one per run. What is
  limited is each response and how many are read at once.
- **Stages run in order**, also validators before oracles, so the record says what was known when.
- **An unlimited number of runs** can be started at once. The caller decides; the site runs one.
- **The execution status of finished runs** stays in the adapter while the page is open, one
  short text per run.
