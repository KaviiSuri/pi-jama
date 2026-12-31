# Pull requests of chats

The session tab can show a branch's PR, pasted links and PRs the agent created. Inbox is narrower. Outside task workspaces, a successful `gh pr create` (or `gh pr new`) that prints a single PR URL on its own line, or a recognized `create_pull_request` tool result, raises a read-only inspection. The request key is the normalized PR URL in that conversation. Retrying the command does not create a second review. Pushes do not raise requests. Dismissal does not approve, merge or comment.

This is a tool-result heuristic, not a GitHub webhook. Use one create command per call. Shell wrappers, redirected output, commands that also query GitHub, ambiguous links and PRs made outside the agent may not be recognized. The detector cannot prove the origin of text printed by a shell command. Task PRs use the board's own review instead.

## Reading the diff

Expand the request. The Pi owner's `gh` reads GitHub, not the checkout. The label shows the base branch, base tip and head; GitHub supplies the PR patches from the common ancestor. Hover for full hashes. Fold a file with its header. Refresh or reopen after a push. Each page checks the revision before and after reading. GitHub can omit large or binary patches and limits the list to 3,000 files. Open on GitHub stays available.

The board pins new PR offers to the head, target branch and base tip. If they differ, send the work back for fresh review. The board rechecks on landing; GitHub's atomic `--match-head-commit` covers the head, not a concurrent base update after the final check. Older requests without a pinned base label their preview as live. Local reviews keep the board viewer.

## Regression checks

With the pinned `vendor/worktree` and `vendor/pulls` installed, run `node --test plugins/pulls/test/*.test.ts` and `node --test --test-name-pattern='GitHub|offers a pull|review|legacy|desks|landing' plugins/board/test/*.test.ts`. The chat test uses a scripted agent and a stand-in `gh`; the board tests use disposable repositories.
