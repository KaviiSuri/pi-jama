# Bots

Make a bot when you want to give several chats the same job. For example, give Milo the job “Plan quiet weekend hikes. Ask about travel time and elevation before suggesting a trail.” Start one chat for this Saturday and another for a summer trip. Each gets Milo’s job, but neither gets the other’s transcript.

## What belongs where

- A bot is a private Pi workspace. Its name, sharing, archive and settings belong to Pi. Private controls who can see the place, not what the model can do on your machine. Check the tools and machine available to its sessions before sharing it.
- The job is an Instructions item called **Job**. Editing it changes the instructions for future turns, including in existing chats. It does not rewrite past messages.
- Keep shared notes in Documents at the bot level. Mention the document when you want a chat to use it. A document in an individual chat stays there. There is no automatic cross-chat memory.
- Each chat is a Pi session with its own agent and history. Pausing new chats on the bot page does not interrupt running sessions or disable other ways to start a session.
- Bots stores only the character and pause setting. The artwork is bundled locally; see [Bloub credits](bloub/README.md).

The plugin runs without Tasks, a messaging account or a separate model subscription. It uses Pi’s configured model. It does not connect to Telegram, Discord or Slack.
