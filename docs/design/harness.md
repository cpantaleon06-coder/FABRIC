# The team harness

*Agents that share work* in the workspace that `fabric open` serves. A person writes a goal and a team. The first
agent leads: it answers, or gives parts to others, sees what came back and decides again. Each agent has a memory
that fills by itself and that only it reads.

It is `packages/harness`: Python 3.10 or newer, standard library only, on the person's computer. Its layers and job
states follow [Kosmonaut Harness](https://github.com/cpantaleon06-coder/Kosmonaut-Harness), by the same author; the code
is new. SQLite takes the place of its Postgres, and there is no container because these agents run no commands.

| Folder | Role |
| --- | --- |
| `controller/` | One JSON request a line in, one reply a line out. It opens no port: `fabric open` passes the page's requests |
| `brain/` | Runs one job from start to finish. The only part that knows the others |
| `harness/` | The agent loop, the prompt and the model client |
| `memory/` | What each agent remembers |
| `jobs/` | Job states, the queue, leases and the log |

The hosted site has no Python, so this team is not there. Its document workspace and its [agent team](team.md) run in the browser.

## Who decides what

| The models decide | Fixed code decides |
| --- | --- |
| Whether to share the work, with whom, and in which words | Who may ask others: only agents the person allows |
| Whether to ask again after a result or a failure | At most 3 levels, 4 parts at a time, 4 turns for each step, 3 calls at once |
| Which lasting facts to keep | No agent asks one that is waiting for it, and no part is given twice, unless it failed |
| | The limit of model calls for the whole team |

A request that breaks a rule is refused, and the agent is told why. An empty or unreadable reply is asked for again.
Every open step has one call set aside for its answer, so the team cannot pass the limit and an agent that waits can
always finish. **Nobody checks the answer**, and the page says so.

## Memory

Nobody has to approve what is remembered.

- **Work**: after each finished step, code keeps what the agent was asked and what it answered, 300 characters of each.
  The latest 200 stay.
- **Facts**: up to three lasting facts that the agent chose in its reply. The latest 20 stay.
- **Notes** that the person wrote. Up to 20, never replaced by the other two.

Before a step, the agent gets its notes, its facts and the three past works that share most words with the task. They
are marked as not checked, and as information, not instructions.

The person sees all of it and can delete any part. Deleting a job deletes the work remembered from it, not the facts.
Text that looks like a key or password is not remembered. That check knows common forms only.

**Automatic memory has a cost.** A wrong answer, or a false sentence in a pasted text, can be remembered and used later.
The agents have no tools, so it can only change words, and the page shows what each step learned.

Isolation is about what code puts in a prompt. An agent can repeat its memory in an answer, and the agent that asked reads it.

## Jobs and the record

A job is `QUEUED`, `RUNNING`, then `COMPLETED`, `FAILED`, `CANCELLED` or `INTERRUPTED`. A worker holds it by a lease of 30
seconds that it renews. When Fabric closes, the lease runs out and the job is marked `INTERRUPTED`; it does not go on by itself.
A worker that lost its job can write nothing more to the log or to the memory. An answer and what is learned from it are saved together.

The log is hash-chained in the format of `@fabric/exec`. Python writes it, and the page checks it again with its own code.
A seal is not a signature: whoever can write to the folder can write a new log.

## The model

Three settings, from the environment or from the project's `.env`, which must not be in git:

```sh
FABRIC_MODEL_URL=http://localhost:11434/v1
FABRIC_MODEL=gemma4:latest
FABRIC_MODEL_KEY=
```

Without them it uses the hosted site's free model, about 100 calls a day. Any service with the OpenAI chat format works. All three
come from one place, so a `.env` that came with a project never gets the key in your environment. The key is not sent to the
page or after a redirect. The address must be HTTPS or on this computer, and the person agrees to it before each job.

## Limits

- The agents use no tools and do not browse.
- The lead may do all the work itself. With the free model it often does, also when a goal has parts.
- The task board of `fabric open`, for coding agents, is separate.
- The memory stays in `.fabric/harness` of the project. It is not in the browser's backup.

Tests: `python3 -m unittest discover -s packages/harness/tests` and `tests/e2e/crew.e2e.mjs`, with a scripted model.
