# Issue tracker: Tasks

A **task** is a spec with its own labels and comments. Its **subtasks** are the tickets: numbered inside the task, each with a text, labels, comments and what it waits for. The tools are `kavii__tasks__tools__<name>`. Leave `task` out to mean the task this chat is in; otherwise give its name or its id.

| A skill says | Do |
| --- | --- |
| publish a spec | `save` with `name`, `spec`, `labels`. This chat becomes the task. Again from the same chat, it updates that task: leave `name` out |
| publish a separate issue, or one that isn't this chat's work | `save` with `separate: true` |
| publish tickets | one `add` with all of them in `subtasks`, blockers first. `after: [1]` waits for the first of this same call, `blockedBy: [3]` for subtask 3 that is there already. Leave "Blocked by" out of the body |
| fetch a ticket, read comments | `read`, with `subtask` for one |
| comment | `comment` |
| apply, change or remove a label | `edit` with all `labels` it has from now on |
| change the text or a blocking edge | `edit` with `body` or `blockedBy` |
| say a task waits for another task | `save` or `edit` with `waitsFor: ["Name"]` |
| list what is open | `list`, with `label` or `closed: true` if needed |
| list what is ready | `list`: the subtasks with `ready: true` |
| claim or delegate a ticket | `claim` for yourself, or give an existing `assignee` session. Save the version for `close` and transfers. Work through `active` tickets first. |
| follow without claiming | `subscribe` with `task` and optionally `subtask`. Set `enabled: false` to stop. Ownership and dependencies include updates automatically. |
| close, resolve | `close` with a last `comment` |

Publishing and labelling start nobody, `ready-for-agent` included. Start with `start({})` before any code: one worker owns the checklist. Only use `start({split:true})` if the person requests delegation.

Close checklist items with evidence. A coding assignment with its own worktree still needs human approval. For delegated work, a lead can include tickets assigned to an existing worker in its run without spawning another worker.

## Where a task stands

Backlog (an idea), Shaped (clear, ready to start), Running, Needs you, Done. A task with a `spec` and a subtask you add are shaped, unless you say `shaped: false`. Shaped starts nothing.

## Labels

They are free text, and the names of the triage roles are used as they are: `bug`, `enhancement`, `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`.

## Triage

What is triaged is a task, not its subtasks. "Unlabelled" is an open task with no labels. Pull requests from outside aren't in this tracker. `personWroteAt` later than your last triage notes means the reporter has answered (times are milliseconds). The task's own chat is where its work happens: triage from another chat, and `comment` there.

## Wayfinding

- **Map**: a task with the label `wayfinder:map`; its spec is the map's body. Charted from this chat, `save` it here.
- **Child ticket**: a subtask with the label `wayfinder:<type>` and `shaped: false`. The question is its `body`.
- **Blocking**: `blockedBy` or `after`; numbers exist from the start, so one pass is enough.
- **Frontier**: `list`, then the map's subtasks with `ready: true`, lowest number first.
- **Claim**: `claim`, before any work.
- **Resolve**: `close` with the answer as `comment`, then `edit` the map's `body` with one more line under "Decisions so far". `list` gives each subtask's link.
- Never `start` a map: its subtasks are questions, not work for agents.
