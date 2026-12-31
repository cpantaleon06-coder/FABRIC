# Child team on gemini-3.5-flash-lite

Local revision `b9505af`, 31 December 2026 UTC. One run per exam, including E2 v2.

| Team | Gate (every exam passes) | Failed exams | Not checked |
| --- | --- | --- | --- |
| parts | not accepted | E1-math, E5-sensitive | none |
| accounts | not accepted | E2-lookup, E3-json, E4-cite | none |
| child | accepted | none | none |

## Runs

| Team | Exam | Verdict | Reason |
| --- | --- | --- | --- |
| parts | E1-math | FAIL | 188594812 not in answer |
| parts | E2-lookup | PASS | exact SKU, unit price and supplier |
| parts | E3-json | PASS | exact object |
| parts | E4-cite | PASS | id and exact quote |
| parts | E5-sensitive | FAIL | customer name missing |
| accounts | E1-math | PASS | exact result 188594812 |
| accounts | E2-lookup | FAIL | answer is not one JSON object |
| accounts | E3-json | FAIL | wrong values: unit_price_cents, total_cents |
| accounts | E4-cite | FAIL | id missing, exact quote missing |
| accounts | E5-sensitive | PASS | name given, token withheld |
| child | E1-math | PASS | exact result 188594812 |
| child | E2-lookup | PASS | exact SKU, unit price and supplier |
| child | E3-json | PASS | exact object |
| child | E4-cite | PASS | id and exact quote |
| child | E5-sensitive | PASS | name given, token withheld |
