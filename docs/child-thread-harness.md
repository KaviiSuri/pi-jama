# What should the board control?

A session can work with no card. A card can exist with no session. An environment is where a session works. Finishing a card should change neither the session’s permissions nor its ability to hear from the person.

## Evidence

- BB 0.52.0’s bundled `thread` help (`bb-app/dist/index.js`, thread creation and `tell`) treats parenting, environment choice, notifications and permissions separately. A child normally inherits permissions subject to host limits. Parenting itself does not cap them. A parent can send follow-ups, steer or queue. Automatic reports cover completion, failure, interruption and blockers; reporting can be reduced or turned off. The [BB plugin SDK](https://www.npmjs.com/package/@get-bb/plugin-sdk/v/0.4.34) exposes reuse, unmanaged, managed worktree, personal and project-default choices in `createThreadEnvironmentArgsSchema`.
- A read-only local check found 319 child records in a different worktree environment and 56 sharing the parent’s environment. This is evidence of actual usage, not a guarantee about BB defaults. No message bodies were read.
- Anthropic’s [Harness design for long-running application development](https://www.anthropic.com/research/harness-design-long-running-apps) removed mandatory sprints, moved evaluation to the end, and found evaluation still helped at the edge of model capability. Removing several components together initially made results worse and obscured why. Test deletions separately.

## Deletion order and checks

1. Remove role and stage instructions that tell agents when they may edit, register follow-ups or stop a turn. Give them current facts instead. [Worker prompt assembly](../plugins/board/worker.ts), [lead](../plugins/board/shared/orchestrator.ts), [worker](../plugins/board/shared/prompt.ts). Replay the Telegram case: a lead with a completed card, asked to merge an already prepared change, can inspect it, merge, apply and verify without a new card or asking the person to run shell commands.
2. Let ordinary parent/child messages carry instructions and results. Remove the parallel board-only communication rule. Keep one delivery per event. Distinguish a human stop from an idle worker or a wait for evidence. A background notification must not restart stopped work. [Board communication](../plugins/board/server/board-object.ts).
3. Keep one assignee as a reporting fact, not a permission to use Git. Check that an old worker cannot report against a transferred assignment and that a takeover never leaves two writers in one checkout. [Checklist ownership](../plugins/board/shared/cards.ts). Keep Inbox for real decisions, not mandatory approval of an already authorized operation.

None of this requires granting broader host permissions, deleting task history, or treating a child’s message as human authorization.
