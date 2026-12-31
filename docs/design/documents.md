# Answers checked against documents

*Check documents* on the site, `packages/exec/src/documents.ts` in the package. An agent answers a question
from the visitor's own documents and must quote them. Fixed code finds each quote in its original,
compares what the documents say and lists what waits for a person. A model never decides the result.

## What the code decides

| Result | On the page | When |
| --- | --- | --- |
| `FAIL` | Quote problem | A quote is not in the document it names, the document does not exist, or the quote does not hold the value |
| `CANNOT CHECK` | Needs a look | No citation, a reply in another format, a number in the answer that no quote holds, or a point of the answer that another document contradicts |
| `PASS` | Quotes found | None of the above |

A quote is found when its words are in the original in the same order, whatever the line breaks and the style of
quotation marks, and never from the middle of a word or a number. The page opens it in place, with its line.

## Contradictions

- **Cited.** The agent gives two values for the same fact, and both quotes are found.
- **Text.** Two sentences of different documents share most of their words, name the same codes and have
  other numbers. This needs no model, so it also finds what the agent left out.

One that the answer does not use is shown, and does not hold the answer back.

## Approvals

The visitor chooses which ones wait for them, and all three are on by default: before the documents go to the
model, when a point of the answer differs between documents, and before an answer counts as approved. The choice
is fixed when a check starts and is part of its file. A decision is saved next to the result and never changes it.
Consent before contacting another site is not one of these: it cannot be turned off.

## Record and cost

Each check has the same hash-chained log as an execution: the question and the documents' hashes, the permission,
the model call with its tokens, the reply's hash, the result and every decision with its reason. It is saved
before the call too, so a page that closes leaves a record of what was sent. *History* puts these logs and those of
the runs in one list, and adds up calls, tokens and cost. Runs now record tokens as well, when the
provider reports them. Cost is worked out from the price the visitor types; without it, it is not known.

## The file

*Save the evidence* writes `fabric.document-review/1`: documents, question, approvals, reply, log, conclusions,
hash and the workspace's signature. **It holds the full text of the documents.** `verifyDocumentReview` believes
none of its conclusions: it checks hashes, log and signature and works them out again, with no model. *Ask again on my
agent* puts the same question and documents to the reader's own model, next to what the first agent said.

```js
import { readFile } from "node:fs/promises";
import { verifyDocumentReview } from "@fabric/exec";
console.log(await verifyDocumentReview(JSON.parse(await readFile("document-check.json", "utf8"))));
```

## Limits

- It shows that a quote exists, not that the document is right or that the quote supports the whole answer.
- It compares words and numbers, not meaning. It misses a contradiction written in other words that the agent
  does not cite, and one in words alone. It can point at two sentences that do not contradict each other.
- Text files only, 200,000 characters together. The site's free model takes about 31 KB. Up to 600 sentences with
  numbers are compared, and the page says when there are more.
- An approval names "this visitor". Fabric has no accounts, so it cannot say who that was.
- Whoever holds a file can write another one from the start. The signature shows which key signed it, not who.

Tests: `packages/exec/test/documents.test.ts` and `tests/e2e/documents.e2e.mjs`, with a scripted model.
