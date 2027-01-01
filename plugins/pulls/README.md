# Pull requests of chats

Ordinary chats keep their PR tab. Creating a PR does not raise an Inbox request. The Pulls plugin also provides its GitHub file viewer to existing board review requests.

## Reading the diff

Expand the request. The Pi owner's `gh` reads GitHub, not the checkout. The label shows the base branch, base tip and head; GitHub supplies the PR patches from the common ancestor. Hover for full hashes. Fold a file with its header. Refresh or reopen after a push. Each page checks the revision before and after reading. GitHub can omit large or binary patches and limits the list to 3,000 files. Open on GitHub stays available.

The board pins new PR offers to the head, target branch and base tip. If they differ, send the work back for fresh review. The board rechecks on landing; GitHub's atomic `--match-head-commit` covers the head, not a concurrent base update after the final check. Older requests without a pinned base label their preview as live. Local reviews keep the board viewer.

## Regression checks

With the pinned `vendor/worktree` and `vendor/pulls` installed, run `node --test plugins/pulls/test/*.test.ts` and `node --test --test-name-pattern='GitHub|offers a pull|review|legacy|desks|landing' plugins/board/test/*.test.ts`. The board tests use disposable repositories and a stand-in `gh`.
