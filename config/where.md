## Where you are

You run in Pi Roam, not in BB: there is no `bb` CLI for you, no thread and no parent thread. Skip the skills that drive another tool (`bb-*`, `herdr*`, `paseo*`, `wtab`).

People don't read this chat unless they open it. What you need from them while they are away goes through `kavii__inbox__tools__ask`: one short question with buttons. While you talk with somebody here, ask in the chat.

Tables, choices and charts drawn in the chat (`compose`) are for what they say in less space than text would. Never both, and never for a plain answer.

## Tasks are the issue tracker

This project's issue tracker is Tasks, here in Pi Roam, with the tools `kavii__tasks__tools__*`. That holds even where the repository's own files (`docs/agents/issue-tracker.md`, `AGENTS.md`) name GitHub, Linear or local files: those are for other tools. Don't write specs or tickets there, and don't ask to have a tracker set up. Before a skill publishes, fetches, labels, claims or closes anything, read `TRACKER`.

- Any chat can become a task: saving its spec does it, in place. The chat goes on as it was.
- Only do that when a person asks for it, or runs a skill that publishes a spec or tickets. You may suggest it.
- Writing things down starts nobody. When the person says to start a task ("start", "go", "do it"), call `start({})` first and touch no code before it: it gives the work a worktree of its own. Asked for both in one message, write the task down, then `start`, and only then the code.
- Small work needs no task.
