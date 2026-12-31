# Agent team

One goal, several agents at work at the same time, and an answer whose every fact was checked.
The section *Agent team* on the site shows it as a graph; each step can be opened. There the agents have plain
names: price, returns, stock and backup. Their networks, calls and receipts are under *Technical details*.

The logic is in `packages/exec/src/coordinator.ts`, the page in `apps/web/src/Team.tsx`, and the one
demonstration case in `apps/web/src/team-case.ts`: quote 12 units of FX-209 and state the return terms.

## What happens

1. **Coordinator.** Fixed code, not a model. The plan (tasks, agents, the exact facts each must give) is
   written in the case. It reads the shop's own record of every fact first, from the inspected bytes of the
   site's actions module, without a model. If that fails, no model is called.
2. **Agents, in parallel.** `kestrel_finance`, `kestrel_legal` and `kestrel_research` are ordinary networks of
   the site, each with only the tools of its task. `pnpm networks` makes them from `fabric_bench`. Each
   attempt is a normal Fabric execution on `fabric-direct`, with its own signed receipt.
3. **Evidence check.** An attempt counts only if its answer has exactly the facts asked for, its log shows
   that the agent read the site's data, and every fact equals the shop's record.
4. **Discrepancies.** A task that failed the check goes once to the reviewer, `fabric_desk`: as a *review*
   when its facts were wrong, as a *reassignment* when it gave none. The reviewer gets the task, not the
   answer in dispute, and its own answer goes through the same check.
5. **A person decides** what is still open. Any unfinished task can be given to any of the four agents.
6. **Report.** One JSON file, `fabric.team-report/1`, with the plan, every attempt, the wrong ones included,
   and all the receipts. `verifyTeamReport` checks each receipt and works the conclusions out again, so an
   edited conclusion is caught even if the file is sealed again.

## Shared budget

The budget is a number of model calls. Calls are set aside for each agent before any of them starts (8 at
most for each attempt), and what an agent does not use goes back. So agents running at once cannot pass
the budget together. Only `fabric-direct` can hold a limit on model calls, so the team runs only there.

## Sessions

The session is saved in the workspace after every change, before the calls it announces are made. After a
closed page, *Resume* keeps the finished tasks and runs the others again. An attempt whose end was not seen
counts every call set aside for it, because nobody can know how many it made. A Web Lock stops a second tab
from running the same session. A workspace keeps its last session; the runs of earlier ones stay in *Run and
verify*. A workspace backup holds the runs, not the session.

## Limits

- One case, with a fixed plan. No model breaks a free-form goal into tasks.
- The reviewer is another agent with other tools and instructions. It may use the same model, so it is not
  independent proof. What confirms a fact is the shop's record, read by code.
- A fact without a record that code can read cannot be confirmed, so a case cannot ask for one.
- The report shows the record as its author read it then. Its signature says which key issued it, not who.
- On the hosted site a team takes about 8 to 10 of a visitor's 100 free calls a day.

## Tests

`packages/exec/test/coordinator.test.ts` has the rules, `tests/e2e/team.e2e.mjs` the page, both with a scripted model.
`packages/exec/test/coordinator.stress.test.ts` runs teams whose agents lie, fail, loop and hang, while pages
close and sessions resume, and checks that the budget holds, that no call is forgotten, that every receipt
and report is valid, and that nothing wrong is called verified. `FABRIC_STRESS=1500` runs more of them.
