# The team harness

The first screen of `fabric open`. A person writes what they need, with notes or a document. The first agent leads: it
answers, or gives parts to others, sees what came back and decides again. What the agents learn is for the whole team;
the past work of each one is only for it.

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

The hosted site has no Python, so this team is not there: its first screen, its document checks and its [agent team](team.md)
run in the browser. Without Python, `fabric open` shows that same first screen and says why. With Python, those three agents
of the browser are in *Drafts, step by step*, for work done by hand. Their drafts do not read or write this memory.

## Who decides what

| The models decide | Fixed code decides |
| --- | --- |
| Whether to share the work, with whom, and in which words | Who may ask others: only agents the person allows |
| Whether to ask again after a result or a failure | At most 3 levels, 4 parts at a time, 4 turns for each step, 3 calls at once |
| Which lasting facts to keep | No agent asks one that is waiting for it, and no part is given twice, unless it failed |
| | The limit of model calls for the whole team |
| | Which exact words, and how many words, the final answer must have. It is asked again while calls are left, and the page says what is missing |

A request that breaks a rule is refused, and the agent is told why. An empty or unreadable reply is asked for again.
Every open step has one call set aside for its answer, so the team cannot pass the limit and an agent that waits can
always finish. **Nobody checks the answer**, and the page says so.

With *Show me the parts before the final answer*, the lead waits after each round of parts until the person agrees. The
agreement is in the record. If the lead does all the work itself there are no parts, so it does not wait.

## The document

Every agent gets the document, up to 8 million characters. One that does not fit in a prompt is cut by code: its start and the parts that
share most words with the agent's task. The agent is told so. It can miss what is written in other words. The
record keeps the document's hash and length; the document is beside it, in the same database, until the job is deleted.

## Memory

Nobody has to approve what is remembered.

| | Who reads it | Kept |
| --- | --- | --- |
| **Facts**: up to three lasting facts that an agent chose in its reply, with its name and the job they came from | The whole team | The latest 20 |
| **Notes for everyone** that the person wrote | The whole team | The latest 20 |
| **Work**: what an agent was asked and what it answered, 300 characters of each, kept by code after each finished step | That agent | The latest 200 |
| **Notes for one agent** that the person wrote | That agent | The latest 20 |

Before a step, an agent gets the notes and facts it may read and the three of its past works that share most words with the
task. They are marked as not checked, and as information, not instructions. If a prompt is too long, past work is left out first.
Facts that a project learned before this table existed stay with their agent.

The person sees all of it and can delete any part. Deleting a job deletes the work remembered from it, not the facts.
Text that looks like a key or password is not remembered. That check knows common forms only.

**Automatic memory has a cost.** A wrong answer, or a false sentence in a pasted text, can be remembered and used later,
and a shared fact reaches every agent. Each one says who learned it and where, so a person can find it and delete it.
The agents have no tools, so it can only change words, and the page shows what each step learned.

Keeping past work private is about what code puts in a prompt. An agent can repeat its memory in an answer, and the agent that asked reads it.

## Jobs and the record

A job is `QUEUED`, `RUNNING`, then `COMPLETED`, `FAILED`, `CANCELLED` or `INTERRUPTED`. A worker holds it by a lease of 30
seconds that it renews. When Fabric closes, the lease runs out and the job is marked `INTERRUPTED`; it does not go on by itself.
A worker that lost its job can write nothing more to the log or to the memory. An answer and what is learned from it are saved together.

The log is hash-chained in the format of `@fabric/exec`. Python writes it, and the page checks it again with its own code.
A seal is not a signature: whoever can write to the folder can write a new log.

*History* in `fabric open` shows three records together, by time: this team's jobs, the [task board](../use/cli.md) and what was
done in this browser. Nothing is copied: each record stays where it was written, and the page says if one cannot be read or was
changed. From the board it shows the last work and the last review of each task. It does not show drafts, or what
was forgotten or deleted. The person is *You*: there are no accounts, so it cannot say which person.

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
An agent can use another model of the same service: write its name in the agent's card.

## Limits

- The agents use no tools and do not browse.
- The lead may do all the work itself. With the free model it often does, also when a goal has parts.
- The coding agents of the task board do not read this memory.
- The memory stays in `.fabric/harness` of the project, on one computer. It is not in the browser's backup, and people on other computers do not share it.
- A project opened with this version cannot save its team in an older one.

Tests: `python3 -m unittest discover -s packages/harness/tests` and `tests/e2e/crew.e2e.mjs`, with a scripted model.
