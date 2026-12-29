# pi-jama

My Pi in the installed Pi Roam app: big changes run as tasks with a lead and subtasks, everything that needs me is in one Inbox, and ordinary chats stay ordinary chats.

This checkout is the live plugin source. Edit and commit here, then run `bin/pi-roam apply` for plugin changes or `bin/configure` for instructions. No separate export repo.

## Set up

Needs the Pi Roam app, Claude Code signed in, `git`, `gh` signed in, and `mise`.

```sh
git clone https://github.com/KaviiSuri/pi-jama.git
cd pi-jama
./setup                  # safe to run again
bin/configure ~/code/x   # optional: make a project for a folder; New project… in the app does the same
PI_NAME=other bin/delete # removes a Pi made beside it, with its sessions; never the default one
```

It sets up the app's own Pi (`default`, port 8799); sessions and settings that are there stay. Another one beside it: `PI_NAME=other PI_PORT=8900 ./setup`.

## How work goes

- **Everything starts in Pi's own composer**, as a plain chat. Beside it are two options: *Worktree* (the chat gets a git worktree and branch of its own) and *Save to Backlog* (kept as a task nobody starts, no model is asked).
- **A chat grows into a task** when I ask for its spec to be saved, run `/to-spec` or `/to-tickets` in it, or use its ⋯ › *Turn into a task*. It stays the same chat. With subtasks it becomes their lead and is called Lead; without any it does the work itself.
- **Nothing starts until I say so**: *Start* on the task's page, or saying "start", "go" or the like in its chat: both are the same action. The chat's turn ends there, and its work comes back to it once it has a worktree.
- **A task can wait for other tasks**, a subtask for subtasks. What was told to start and waits starts by itself once those are done.
- **Every project has a board, and so has Global**, for chats and tasks in no project: *Board* in the sidebar, or under the composer. It is there by itself; a project's comes back when it is removed. It has Backlog, Shaped, Running, Needs you, Done, for tasks alone or with every subtask; a task's own board has the same columns. Chats that are no task are cards there too, marked *Chat*: Running, Needs you (a question or failure) or Idle, until I archive them. It is worked out from facts, no model is asked. *Project lead* there is one chat that adds, shapes and tidies tasks and does none of their work.
- Each task has its own goal, limit, pause and merge rules. Its page shows the spec, then where it stands.
- **Tasks are the issue tracker for skills** (`to-spec`, `to-tickets`, `triage`, `wayfinder`), whatever a repository's own docs name: `config/tracker.md`.
- Each subtask gets a session, a git worktree in `../<repo>.subtasks` and, where the repository is on GitHub, a pull request; elsewhere it merges locally. I see it once its checks are through and the lead has looked at it. Red checks go back to the agent by themselves, twice. **Approve merges it.**
- At most 3 agents per task and 6 over all tasks work at once (task settings). Leads don't count.
- A finished task is archived as one. A new task takes the settings of the project's newest one.

## What reaches the Inbox

The Inbox lists requests first, then failed chats and unread final answers from across projects and Global. A chat with a request appears under that request instead of repeating under Unread. Reading a chat never answers the request. On the board a dot marks new answers without moving the card.

Use the sidebar menu, chat controls or board card to mark an answer unread again. With a chat or its Inbox row focused, **U** toggles read and **H** opens the Snooze menu. Pick a preset or a custom date and time. Edit saved times in *Settings → Snooze presets* on this device.

Snoozed chats leave the active sidebar, including Pinned. Expand *Snoozed* above Archive to see them in wake order. Use a row’s ⋯ menu to change the time or unsnooze. Chats return unread at the chosen time. A new answer ends the snooze early. *Mark all read* clears only the visible unread answers, not requests or snoozes.

Questions, reviews, failures that three retries didn't fix, work the lead didn't look at after two reminders, and a task in which nothing can move. Agents can only ask in one line, with up to four short options and one of them recommended; the tool refuses anything else.

## Complaints

Every agent can say what in this setup got it stuck, confused it or was missing (`kavii__complaints__tools__complain`); it doesn't wait for an answer. *Complaints* in the sidebar counts them together by what they are about, what most chats ran into first, with links to those chats. *Mark as fixed* closes what I have seen; one that comes in later says that it came back. In any chat, "look at the complaints" lets an agent read them, and mark them once their cause is gone. The tool can be switched off for a place, and its lines in the prompt go with it.

## What is here

| | |
| --- | --- |
| [`plugins/bots`](plugins/bots/README.md) | Personal bots with plush characters, a shared job and separate chats |
| `plugins/tasks` | Tasks: their page and row, the project's board and lead, the agents' tools, *Save to Backlog* |
| `plugins/worktree` | The *Worktree* option, the branch in the title bar, and the *Clean up* page |
| `plugins/pulls` | The outside Pull requests plugin, in chats and not in tasks |
| `lib/` | What a composer option needs, for both |
| `plugins/inbox` | The Inbox row and Home tile, short questions, and bringing answers back to the agent |
| `plugins/complaints` | The complaint box: a tool for every agent, a few lines in its prompt that say when to use it, and the *Complaints* page in the sidebar |
| `plugins/look` | Tokyo Night and Haze |
| `derived/` | The task board: our changes to Kanbanestrator, see below |
| `vendor.txt` | Single folders of other people's plugins, pinned: generative UI, worktrees for chats, Mac alerts, annotations, secrets, archive suggestions, chat names, Ardia, pull requests, Neovim |
| `plugins.txt` | Whole plugin repositories, pinned: Claude through the Claude Code sign-in; Automations |
| `config/where.md`, `tracker.md` | What every agent is told besides my global `AGENTS.md`; how skills use Tasks |
| `config/hooks` | Setup scripts for new worktrees, see below |

Git ignores `derived/board`, `vendor` and `local`; `setup` fetches the first two. Sign-ins, data and logs are in `~/Library`, never here.

## Setup scripts for new worktrees

`bin/hooks install` lets `~/.bb-setup/<repo>.sh` run in each new worktree of a chat, a subtask or BB; a script that fails fails the worktree, and its words are shown. It changes `~/.githooks/post-checkout` only: Git LFS still runs first, the repository's own hook last. `bin/hooks restore` puts back what was there (`~/.githooks.before-pi-roam`).

It uses the dispatcher of [bb-plugin-worktree-setup](https://github.com/KaviiSuri/bb-plugin-worktree-setup) unchanged. **Don't press that plugin's *Set up git hooks***: it would replace the hooks, and Git LFS would no longer upload on push. Repositories where husky sets its own `core.hooksPath` run no setup script.

## Cleaning up worktrees

A project's ⋯ › *Clean up worktrees…* lists the worktrees Pi Roam made, for chats and subtasks, in every project. Whoever makes one leaves a note in git's own folder for it (`lib/worktree-mark.ts`); without that note it is never listed, so BB's and those made by hand can't be removed here. Safe means nothing uncommitted, every commit on a remote or in the main branch, no ignored file that differs from the main checkout's, and no chat in it. Anything else asks by name for what would be lost. Branches stay. A branch that was squash-merged counts as not pushed once GitHub deleted it.

## The task board isn't ours

The installer fetches [Kanbanestrator](https://github.com/mitsuhiko/pi-kanban-orchestrator) by Armin Ronacher at `08610b4`. The upstream repository has no redistribution license. This repo does not include the checkout or a conventional patch. `derived/edits.json` records edit positions and inserted lines; `derived/removed.txt` lists files to remove. `bin/board get` verifies the reconstructed Git tree before installing it. Tasks and Pulls depend on this board.

Work on it in `derived/board` (a clone of its own), commit there, then `bin/board save`.

## What was checked in the outside plugins

| Plugin | Source read | Notes |
| --- | --- | --- |
| [claude-sub](https://github.com/svensvx/pi-roam-claude-sub) | all | Anthropic's Agent SDK and the existing sign-in; a local relay takes the account email out |
| [Oddship GenUI](https://github.com/oddship/pi-roam-plugins) | `bin/oddship` pins the installed revision | Used for visuals. The older `edgardo.genui` is switched off. |
| [Worktrees](https://github.com/minhtri2710/worktree-roam) (MIT) | nearly all | Only git, only on request, never `--force` beyond what it showed. Used without `web.tsx`, which adds a menu entry of its own |
| [Desktop alerts](https://github.com/jal-co/pi-roam-stuff) (MIT) | nearly all | Builds a small Mac app with `swiftc`. Used without `worker.ts`, so it tells of requests, not of every run that ends. Its ssh part does nothing without `~/.config/roam/hosts` |
| [Annotations](https://github.com/Yoliani/pi-roam-stack) (MIT) | what is sent and stored, the selection, the worker | Unsent comments stay in this browser. Quotes are escaped and marked as old text. Finds messages by Pi's `data-` marks, so a Pi update may break it |
| [Secrets](https://github.com/Yoliani/pi-roam-stack) (MIT) | server, store, tools, hiding, its threat model | Values only in Pi's own vault; only the owner sees them. It prevents accidents: an agent that may use a key could still take it |
| [Archive suggestions](https://github.com/michaelchiche/pi-roam-plugins) (MIT) | all | Offers a button, never archives by itself. Gives every main agent one more tool, "finished" |
| [Auto title](https://github.com/narumiruna/pi-roam-plugins) (MIT) | all | One model request after each reply. Our prompt keeps the title unless an unrelated topic makes it misleading. with the chat's own model. Only replaces the first-message name or one it gave. The board reads that name, so a chat it named still becomes Lead |
| [Ardia](https://github.com/dbachelder/pi-roam-ardia) (MIT) | how it runs programs, who is let in, the live socket, the agent's tools | Drives a real, signed-in tab through the `ardia` command. Only a person can pick the tab; only the owner's own sessions get it. *Pause Pi* keeps the agent off, reading included. It asks before buying or sending only because it is told to |
| [Pull requests](https://github.com/Yoliani/pi-roam-stack) (MIT) | its GitHub calls, linking, Watch, the parts on the page | Reads GitHub through `gh`, never writes. Used without `web.tsx`: `plugins/pulls` puts it in chats only, as the board does this work in tasks |
| [Automation](https://github.com/badlogic/pi-roam-automation) (MIT) by Mario Zechner | all but its texts and tests | An automation is a thing in a session and wakes that session's agent, on a timer (at least 15 minutes apart) or once; a reminder is a one-off. No network, programs or files, only its own table. An agent makes one without asking, in its own session alone, at most 20 there |
| [Neovim](https://github.com/LittleJianCH/pi-nvim) (**no license**) | server, processes, config sync, its build script | Personal use only, never published; it is in `vendor/`, outside git. Runs `nvim --embed` with `~/.config/nvim` as it is. *Sync config* writes to `~/.config/pi-nvim` on the machine picked, only when pressed. Quit it before updating plugins: that ends the process |

## Changing things

```sh
bin/pi-roam apply                         # after editing a plugin
cd plugins/tasks && npx tsc -p . && node --import @earendil-works/pi-roam/v1/testing/register --test --test-timeout=120000 --test-force-exit test/*.test.ts
```

Keep the timeout: page waits have no deadline of their own, and only a test that times out names the wait it stopped in.

Use `mise exec --` in front of `npx` and `node`. A stored table or a contract that a Pi has seen can't be edited in place ("a history edited in place"): add a version, or `bin/delete` a Pi that holds nothing.
