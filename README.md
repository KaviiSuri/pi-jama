# pi-jama

My Pi in the installed Pi Roam app: tasks have one worker unless I ask for delegation, everything that needs me is in one Inbox, and ordinary chats stay ordinary chats.

This checkout is the live plugin source. Edit and commit here, then run `bin/pi-roam apply` for plugin changes or `bin/configure` for instructions. No separate export repo.

## Set up

Already have Voice installed separately? [Switch sources](#voice) before updating the live checkout or running setup.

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

- **Everything starts in Pi's own composer**, as a plain chat. Beside it are two options: *Worktree from* (default for Git projects: origin’s default branch when known, another local or remote branch, or *Work in current checkout*) and *Save to Backlog* (kept as a task nobody starts, no model is asked).
- **A chat grows into a task** when I ask for its spec to be saved, run `/to-spec` or `/to-tickets` in it, or use its ⋯ › *Turn into a task*. It stays the same chat. One agent owns the task and its checklist. Ask for delegation (`start({split:true})`) to use separate workers.
- **Nothing starts until I say so**: *Start* on the task's page, or saying "start", "go" or the like in its chat: both are the same action. The chat's turn ends there, and its work comes back to it once it has a worktree.
- **A task can wait for other tasks**, a subtask for subtasks. What was told to start and waits starts by itself once those are done.
- **Every project has a board, and so has Global**, for chats and tasks in no project: *Board* in the sidebar, or under the composer. It is there by itself; a project's comes back when it is removed. It has Backlog, Shaped, Running, Needs you, Done, for tasks alone or with every subtask; a task's own board has the same columns. Chats that are no task are cards there too, marked *Chat*: Running, Needs you (a question or failure) or Idle, until I archive them. It is worked out from facts, no model is asked. *Project lead* there is one chat that adds, shapes and tidies tasks and does none of their work.
- Each task has its own goal, limit, pause and merge rules. Its page shows the spec, then where it stands.
- **Tasks are the issue tracker for skills** (`to-spec`, `to-tickets`, `triage`, `wayfinder`), whatever a repository's own docs name: `config/tracker.md`.
- **Delegated subtasks** normally run as native helpers in the task lead’s chat. Open the subtask’s Agent tab to read or message that helper. Choose a separate session at start or [promote an idle helper](plugins/board/README.md#promote-a-helper) when it needs a sidebar chat.
- The project lead and initiating chat get task changes automatically. Other conversations can follow a task or subtask. Questions and reviews still go to people in Inbox.
- Each delegated code change has its own git worktree in `../<repo>.subtasks` and, on GitHub, a pull request. Red checks go back to the agent by themselves, twice. **Approve merges it.**
- At most 3 agents per task and 6 over all tasks work at once (task settings). Leads don't count.
- A finished task is archived as one. A new task takes the settings of the project's newest one.

Workers can park with `wait_for` (paused or waiting for evidence) without opening a request. A message from the person can resume the work. Dismissing a board request does not restart the worker.

## What reaches the Inbox

The Inbox lists requests first, then failed chats and unread final answers from across projects and Global. A chat with a request appears under that request instead of repeating under Unread. Reading a chat never answers the request. On the board a dot marks new answers without moving the card.

Use the sidebar menu, chat controls or board card to mark an answer unread again. With a chat or its Inbox row focused, **U** toggles read and **H** opens the Snooze menu. Pick a preset or a custom date and time. Edit saved times in *Settings → Snooze presets* on this device.

Snoozed chats leave the active sidebar, including Pinned. Expand *Snoozed* above Archive to see them in wake order. Use a row’s ⋯ menu to change the time or unsnooze. Chats return unread at the chosen time. A new answer ends the snooze early. *Mark all read* clears only the visible unread answers, not requests or snoozes.

Questions, reviews, failures that three retries didn't fix, and a task in which nothing can move. Agents can only ask in one line, with up to four short options and one of them recommended; the tool refuses anything else.

## Complaints

Agents can report setup problems with `kavii__complaints__triage__complain` without access to Ops. The reports share one store. Put **Complaint box** in Ops to give its agents the read and resolve tools. **Complaints** groups reports by subject and links back to the chats. *Mark as fixed* closes only the reports already seen. The Complaints and Skill library pages are movable: on a new Pi, make them with the respective dashboard tools in the workspace you choose.

## What is here

| | |
| --- | --- |
| [`plugins/bots`](plugins/bots/README.md) | Personal bots with plush characters, a shared job and separate chats |
| [`plugins/voice`](plugins/voice/README.md) | Voice, Dictate and Read aloud (`badlogic.voice`) |
| `plugins/tasks` | Tasks: their page and row, the project's board and lead, the agents' tools, *Save to Backlog* |
| `plugins/worktree` | The *Worktree from* picker, the branch beside the model and in the title bar, and the *Clean up* page |
| `plugins/pulls` | The outside Pull requests plugin, in chats and not in tasks |
| `lib/` | What a composer option needs, for both |
| `plugins/inbox` | The Inbox row and Home tile, short questions, and bringing answers back to the agent |
| `plugins/complaints` | The complaint box: a tool for every agent, a few lines in its prompt that say when to use it, and the *Complaints* page in the sidebar |
| `plugins/look` | Tokyo Night and Haze |
| [`plugins/board`](plugins/board) | Task board, agents and diff viewer |
| `vendor.txt` | Single folders of other people's plugins, pinned: generative UI, worktrees for chats, Mac alerts, annotations, secrets, archive suggestions, chat names, Ardia, pull requests, Neovim |
| `plugins.txt` | Whole plugin repositories, pinned: Claude through the Claude Code sign-in |
| `config/where.md`, `tracker.md` | What every agent is told besides my global `AGENTS.md`; how skills use Tasks |
| `config/hooks` | Setup scripts for new worktrees, see below |

Git ignores `vendor` and `local`; `setup` fetches external plugins. Sign-ins, data and logs are in `~/Library`, never here.

## Setup scripts for new worktrees

`bin/hooks install` lets `~/.bb-setup/<repo>.sh` run in each new worktree of a chat, a subtask or BB; a script that fails fails the worktree, and its words are shown. It changes `~/.githooks/post-checkout` only: Git LFS still runs first, the repository's own hook last. `bin/hooks restore` puts back what was there (`~/.githooks.before-pi-roam`).

It uses the dispatcher of [bb-plugin-worktree-setup](https://github.com/KaviiSuri/bb-plugin-worktree-setup) unchanged. **Don't press that plugin's *Set up git hooks***: it would replace the hooks, and Git LFS would no longer upload on push. Repositories where husky sets its own `core.hooksPath` run no setup script.

## Cleaning up worktrees

A project's ⋯ › *Clean up worktrees…* lists the worktrees Pi Roam made, for chats and subtasks, in every project. Whoever makes one leaves a note in git's own folder for it (`lib/worktree-mark.ts`); without that note it is never listed, so BB's and those made by hand can't be removed here. Safe means nothing uncommitted, every commit on a remote or in the main branch, no ignored file that differs from the main checkout's, and no chat in it. Anything else asks by name for what would be lost. Branches stay. A branch that was squash-merged counts as not pushed once GitHub deleted it.

## Voice

For the [shared reply footer](plugins/answer-foot/README.md), end calls and run `bin/oddship` before `bin/pi-roam apply` on an existing installation. This lets Read aloud and GenUI cards appear together.

Edit `plugins/voice` here. The root `chord.plugins` glob includes it. Do not install a second copy or add it to `vendor.txt`. For a fresh Pi, use the normal setup above. For tests, use Node 26.15.1 or newer with a space-free executable path (the fake server uses a shebang):

```sh
(cd plugins/voice && npm ci --ignore-scripts && npm run check && npm test)
```

**Switch from a standalone folder on the default Pi.** Two folders claiming `badlogic.voice` can leave both unloaded. Finish all calls and recordings first. Check `bin/pi-roam plugin sources --json` and `bin/pi-roam plugin list`. Confirm the old source is a directory providing only Voice, and that `~/.config/pi/server/default/plugins/pi-jama` points to this checkout. Keep the old checkout intact. Have the reviewed update fetched and ready to fast-forward, with no unrelated plugin changes pending.

1. Before bringing `plugins/voice` into the live checkout, run `bin/pi-roam plugin remove dir:/absolute/path/to/pi-roam-voice` using the exact `source` from the listing. This stops Voice and keeps its data. If removal fails, stop here.
2. Fast-forward the live checkout to the reviewed commit. Run `bin/pi-roam apply` once. Do not register the bundle again or run setup for this switch.
3. Confirm one loaded `badlogic.voice` in `bin/pi-roam plugin list --json` and no old entry in `plugin sources`. Reload the page. Check the existing speech service and voice selection, then try Dictate, Voice, manual unmute and Read aloud.

To roll back, end calls, move `plugins/voice` outside the checkout temporarily, apply, then run `bin/pi-roam plugin install /absolute/path/to/pi-roam-voice --yes`. Keep the bundled folder out of discovery until switching back. Do not delete speech data or reset unrelated changes.

## Task board

Edit `plugins/board` directly. It is part of this repository, based on [Kanbanestrator](https://github.com/mitsuhiko/pi-kanban-orchestrator/tree/08610b4941c2c4698ab8ecd8c06512c44f0277ad) by Armin Ronacher. The same commit can change the board and Tasks. No separate checkout or generation step is needed.

## What was checked in the outside plugins

| Plugin | Source read | Notes |
| --- | --- | --- |
| [claude-sub](https://github.com/svensvx/pi-roam-claude-sub) | all | Anthropic's Agent SDK and the existing sign-in; a local relay takes the account email out |
| [Oddship GenUI](https://github.com/oddship/pi-roam-plugins) | `bin/oddship` pins the revision and applies `config/oddship/` patches for automatic previews and visual authoring | Used for visuals. The older `edgardo.genui` is switched off. |
| [Worktrees](https://github.com/minhtri2710/worktree-roam) (MIT) | nearly all | Only git, only on request, never `--force` beyond what it showed. Used without `web.tsx`, which adds a menu entry of its own |
| [Desktop alerts](https://github.com/jal-co/pi-roam-stuff) (MIT) | nearly all | Builds a small Mac app with `swiftc`. Used without `worker.ts`, so it tells of requests, not of every run that ends. Its ssh part does nothing without `~/.config/roam/hosts` |
| [Annotations](https://github.com/Yoliani/pi-roam-stack) (MIT) | what is sent and stored, the selection, the worker | Unsent comments stay in this browser. Quotes are escaped and marked as old text. Finds messages by Pi's `data-` marks, so a Pi update may break it |
| [Secrets](https://github.com/Yoliani/pi-roam-stack) (MIT) | server, store, tools, hiding, its threat model | Values only in Pi's own vault; only the owner sees them. It prevents accidents: an agent that may use a key could still take it |
| [Archive suggestions](https://github.com/michaelchiche/pi-roam-plugins) (MIT) | all | Offers a button, never archives by itself. Gives every main agent one more tool, "finished" |
| [Auto title](https://github.com/narumiruna/pi-roam-plugins) (MIT) | all | One model request after each reply. Our prompt keeps the title unless an unrelated topic makes it misleading. with the chat's own model. Only replaces the first-message name or one it gave. The board reads that name, so a chat it named still becomes Lead |
| [Ardia](https://github.com/dbachelder/pi-roam-ardia) (MIT) | how it runs programs, who is let in, the live socket, the agent's tools | Drives a real, signed-in tab through the `ardia` command. Only a person can pick the tab; only the owner's own sessions get it. *Pause Pi* keeps the agent off, reading included. It asks before buying or sending only because it is told to |
| [Pull requests](https://github.com/Yoliani/pi-roam-stack) (MIT) | its GitHub calls, linking, Watch, the parts on the page | Reads GitHub through `gh`, never writes. Used without `web.tsx`: `plugins/pulls` puts it in chats only, as the board does this work in tasks |
| [SuperDAO Automations](https://github.com/T3-Venture-Labs-Limited/pi-roam-plugins/tree/main/automations) (MIT) | pinned in `setup` under `local/t3` | Schedules, webhooks and watched folders can start a fresh session or reuse one. Only the automations folder is installed. |
| [Neovim](https://github.com/LittleJianCH/pi-nvim) (**no license**) | server, processes, config sync, its build script | Personal use only, never published; it is in `vendor/`, outside git. Runs `nvim --embed` with `~/.config/nvim` as it is. *Sync config* writes to `~/.config/pi-nvim` on the machine picked, only when pressed. Quit it before updating plugins: that ends the process |

## Changing things

```sh
bin/pi-roam apply                         # after editing a plugin
cd plugins/tasks && npx tsc -p . && node --import @earendil-works/pi-roam/v1/testing/register --test --test-timeout=120000 --test-force-exit test/*.test.ts
```

Keep the timeout: page waits have no deadline of their own, and only a test that times out names the wait it stopped in.

Use `mise exec --` in front of `npx` and `node`. A stored table or a contract that a Pi has seen can't be edited in place ("a history edited in place"): add a version, or `bin/delete` a Pi that holds nothing.
