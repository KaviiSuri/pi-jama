# Task coordination

**Design implication:** Give each task at most one owner. Let a worker own several tasks without starting them all. A subscription should control which updates someone receives; a separate rule should decide whether to wake a worker.

## Claude Code agent teams

The lead can assign even a blocked task. A teammate choosing its own next task waits until it finishes the current one, then picks an unassigned, unblocked task. Anthropic recommends 5–6 tasks per teammate to leave room for reassignment. That’s a planning guideline, not a concurrency target. [Assignment and claims](https://code.claude.com/docs/en/agent-teams#assign-and-claim-tasks) · [Task sizing](https://code.claude.com/docs/en/agent-teams#size-tasks-appropriately)

## Linear

- **Ownership:** An issue can be unassigned or assigned to one person. A teammate can own many issues. Delegating to an agent leaves the human assignee accountable, and the issue stays in their My Issues view. [Assign and delegate issues](https://linear.app/docs/assigning-issues)
- **Subscriptions:** Assignment automatically subscribes the assignee. Others can subscribe manually without taking ownership. Notification preferences determine which updates reach subscribers. [Notifications](https://linear.app/docs/notifications#subscribing-to-an-issue)
- **Agent activation:** Mentioning an agent or delegating an issue creates an agent session. Linear tells integrations to start work on a `created` webhook and handle follow-up messages in the existing session on `prompted`. These are explicit triggers, separate from subscription settings. [Agent interaction](https://linear.app/developers/agent-interaction)

Claude Code also [automatically notifies the lead](https://code.claude.com/docs/en/agent-teams) when a teammate finishes and stops, including its final answer or API error. Dependencies unblock automatically. A teammate stopping and a task finishing are different events: a worker with three assignments may continue without going idle.

## Paperclip

[Issues API](https://docs.paperclip.ing/reference/api/issues/) uses atomic checkout. A competing checkout gets a conflict, not a second assignment. Resolving the last blocker wakes a dependent; all children reaching terminal states wakes their parent. The [agent instructions](https://github.com/paperclipai/paperclip/blob/master/skills/paperclip/SKILL.md) tell agents to skip blocked tasks when nothing has changed. Pi should enforce that in software rather than asking the agent to check.

## Agent2Agent and GitHub

[A2A §3.1.6](https://a2a-protocol.org/latest/specification/) starts a task subscription with current state, then streams changes. Multiple clients may follow the same task. [GitHub](https://docs.github.com/en/subscriptions-and-notifications/get-started/configuring-notifications) treats assignment, review requests and mentions as participation and allows other watchers. Neither pattern makes observing a task a claim on it.

## In Pi

A Tasks subtask is a ticket. A board coding assignment is the worker's worktree and human review boundary. Several tickets can share that boundary. They do not each need their own branch, chat, or approval. A session can also hold tickets across tasks. Ordering is per board, not a global lock across projects.

- **Ownership.** `claim({subtask: 2})` returns the session and assignment version. `assignee` targets an existing session in this project. `read` and `list` show ownership, version and whether a ticket is active. The first unblocked ticket by number is active for each worker. `close({subtask: 2, version, comment})` records evidence, not a merge. An owner or lead transfers an assignment by claiming with the current version and new assignee. After transfer even a returning owner needs the new version. Ordinary labels, including the old `claimed` text, are not proof of identity. Resolve any legacy claims before upgrading; an old label alone doesn't reserve a ticket.
- **Reuse.** Start a coding assignment, then assign related checklist items to its session before including them in a lead's run. A run starts unassigned coding cards, but routes assigned items to the existing worker. A claim on its own starts nobody. The worker gets the next available item once, not a timed reminder. Pauses, pending questions and external waits take precedence. Keep the worktree open through the last item and submit the combined change for review. Independent code changes that need separate reviews should still use separate worktrees.
- **Subscriptions.** `subscribe({task: "Name"})` follows a task; add `subtask` to narrow it, or `enabled: false` to remove the explicit watch. Owners, initial delegators and dependency consumers follow implicitly. A subscription grants no authority. People get the existing native review request; there is no separate agent reviewer role. Use a watch for another agent reviewing work.
- **Delivery.** Watching returns a snapshot. Later requests include changed state, latest comment and evidence, coalesced by item. The thread remains the full history. A successful final response acknowledges those revisions. No observer wake for progress. Run leads get terminal results asynchronously, grouped while busy, with a durable submission ID and no second end-of-run wake. Review still goes to people; a review offer is not a landed result.

## Review checks

Run on Node 26 with dependencies installed:

```sh
node --import @earendil-works/pi-roam/v1/testing/register --test --test-timeout=120000 --test-concurrency=2 --test-force-exit plugins/{board,tasks}/test/*.test.ts
```

1. Race two claims. Exactly one succeeds. Transfer away and back, then reject the original version without recording late evidence.
2. Assign one worker two tickets. Complete A while B is open. The lead receives A before B finishes and no extra session is created. Restart and check there is no duplicate result.
3. Subscribe without claiming. Verify only the selected ticket appears, progress starts no turn, and unsubscribing stops delivery. A dependency plus an explicit subscription should still produce only one update.
4. Park a worker waiting on a device. Verify capacity is released, no reminder starts a generation, and human input resumes it. Dismissing a question must not silently approve anything.
