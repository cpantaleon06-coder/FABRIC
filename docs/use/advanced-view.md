# Advanced view

**Bring your own task, coordinate contributors and review the result.**

Open it from *More* in the notebook, or at `/?advanced`. Paste a brief and optional source text, or load a text,
Markdown or CSV file. Adjust the team before starting. One editor can work alone. With multiple
roles, up to two agents run concurrently. Open a role to override the provider model, add role notes,
exclude direct document input or select earlier answers. The editor receives all answers.
Enable Pause before editor to require a separate approval. Cancel individual requests or stop the team.
Rerunning skips completed answers. The activity log covers the latest run until switching tasks or reloading.
Manual answers also work offline after the page loads. Required phrases check exact text only.
Download a task as JSON to import it on another device. A revision keeps the previous task.
Exports include notes and sources. Answers may quote source material even when direct input is off.
All roles share the configured provider. A cancellation discards late results but cannot reverse billing.
After synthesis open Adaptive review. Invite specific roles to read the full draft, including any
quoted material. This loop omits direct memory, source files and tools. Each round requests
structured reviews. Automatic mode orders reviewers by observed objection frequency and response
time within the current task session. It starts in pairs and can switch to sequential checks.
Automatic mode collects all feedback when only one editor call remains, near the round limit or
when multiple reviewers have raised objections. Sequential mode stops at the first objection. Parallel review collects every vote in pairs.
Automatic and Sequential skip reviewer requests for drafts already failing local checks.
An approval names the exact passages it depends on. A rewrite that changes one of them, or an approval that names none,
sends that reviewer back first. An approval whose passages are intact waits, and its reviewer does the final check.
It never counts for the new text: all invited reviewers must approve the same final draft, and code checks the required
phrases and length again. Collecting all feedback, as above, asks everyone at once.
Deferred checks measure skipped requests within a round, not a guaranteed reduction in total cost.
Scheduling samples stay in memory and reset on reload, task switch or manual reset.
Repeated drafts and local regressions stop the loop. Save a proposal as a separate task before
leaving. Existing request budgets and the optional editor approval apply to every round.

Role tools are off by default. Enable exact line search or draft checks on a tool-capable model.
To allow a second opinion, enable consultations on both the editor and each willing contributor.
Only the editor can request one critique per contributor per run. A critique receives the role, goal and its prior answer.
Each task allows five provider attempts per role by default (adjustable from zero to 50). Failed attempts count.
The browser reserves calls before sending. This is a local usage control, not a billing cap. Revisions reset counters.
Role memory is explicitly saved, included in exports and reused in revisions. Forgetting affects only the current copy.
Word and phrase checks flag issues for human review without blocking the next step.


For Pages run `pnpm --dir apps/web build:workspace https://your-host.example` and deploy
`.cache/workspace`. Use the exact site origin. This build includes only the document workspace
network. The model service still needs its AI and quota bindings.

With `fabric open`, on your computer, the same question goes to a team of agents that remember (`docs/design/harness.md`),
and *History* shows what they, your coding agents and you did. What is above is then in *Drafts, step by step*.

This view opens with one question, *What do you need?*, and one button. *Show all options* adds the projects, the
editor and each agent's settings. Below it, *Check an agent's work* has the tools that test agents: *Agent team*, *Check a file*,
*Find agents*, *Ask another site*, *Agent scores* and *Run and verify*. They use Kestrel Parts, a made-up shop.
The first screen with one question, the explanations and the chat with the shop's agent open only on
localhost, at `/?lab`.
