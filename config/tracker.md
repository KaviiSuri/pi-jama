# Issue tracker: Tasks

A **task** is a spec with its own labels and comments. Its **subtasks** are the tickets: numbered inside the task, each with a text, labels, comments and what it waits for. The tools are `kavii__tasks__tools__<name>`. Leave `task` out to mean the task this chat is in; otherwise give its name or its id.

Keep discussion and small untracked changes in chat. When publishing, track one independent outcome per project task. If this chat shaped the outcome, make this chat the task. Work that contributes to it belongs underneath as subtasks, regardless of worker count.

| A skill says | Do |
| --- | --- |
| publish a spec | `save` with `name`, `spec`, `labels`. This chat becomes the task. Again from the same chat, it updates that task: leave `name` out |
| file independent work on the parent board | `save` with `separate: true`. This leaves the chat in place and the new task unassigned. The dedicated project Lead always files this way |
| publish tickets | one `add` with all of them in `subtasks`, blockers first. `after: [1]` waits for the first of this same call, `blockedBy: [3]` for subtask 3 that is there already. Leave "Blocked by" out of the body |
| fetch a ticket, read comments | `read`, with `subtask` for one |
| comment | `comment` |
| apply, change or remove a label | `edit` with all `labels` it has from now on |
| change the text or a blocking edge | `edit` with `body` or `blockedBy` |
| say a task waits for another task | `save` or `edit` with `waitsFor: ["Name"]` |
| list what is open | `list`, with `label` or `closed: true` if needed |
| list what is ready | `list`: the subtasks with `ready: true` |
| claim or delegate a ticket | `claim` for yourself, or give `assignee` a project session id or a helper name in this chat. Keep the version for `close` and transfers. Independent tickets can finish in any order. |
| follow without claiming | `subscribe` with `task` and optionally `subtask`. This follows from the current conversation only. Set `enabled: false` here to stop. Project and initiating leads, owners and dependencies still get automatic updates. |
| close, resolve | `close` with a last `comment` |

When delegation is authorized, reuse an agent or spawn one with its instructions. In a Git repository, native helper spawn defaults to a new worktree. Use `location: null` to share or `location: {folder: "/absolute/path"}` to reuse a checkout. A worktree starts at HEAD, without uncommitted edits. Coordinate writes in shared folders.

Assignment and updates are information, not permission to start. Record evidence or a PR link with `close`. Closing never merges code. For managed review, `start({})` requests an isolated assignment and `start({split:true})` keeps this chat as lead. Use `ready` for a managed change.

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
