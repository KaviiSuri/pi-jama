# Bots

Choose **New bot**, pick a character, and give it a name and a job. For example: “Plan quiet weekend hikes. Ask about travel time and elevation before suggesting a trail.” Pi opens the chat with the composer ready. Select the bot in **Bots** to return to that same chat, even after a reload.

Use **… → Bot details** to edit the job or character, open settings and documents, or inspect **Chat history**. History lists the native sessions you can see, newest activity first. Opening another session there doesn't change which one the sidebar opens. The status includes work and requests in any visible chat. The row's native menu still handles renaming, sharing, moving and archiving the bot.

## Working folder

New bots get a fresh folder under `~/Bots` on **This device**. Pi adds a number if the name is taken. To use a folder you already have, choose it in **New bot**. A working folder sets where tools start, not which files they can access.

In **Bot details → Working folder**, choose a folder and review the paths before pressing **Use this folder**. This changes your primary chat and the default for new chats, including on older bots that started in scratch folders. It leaves other chats, transcripts and files in place. Renaming or archiving a bot doesn't move or delete its folder. The path is part of Pi's Session defaults, visible to people who can read them.

## What belongs where

- A bot is a private Pi workspace. Its name, sharing, archive and settings belong to Pi. Private controls who can see the place, not what the model can do on your machine. Check the tools and machine available to its sessions before sharing it.
- The job is an Instructions item called **Job**. Editing it changes the instructions for future turns, including in existing chats. It does not rewrite past messages.
- Each chat is a native Pi session with its own agent and history. Mention a bot-level document to use it in a chat. There is no automatic cross-chat memory.
- Bots stores the character, pause setting and one primary session ID per person per bot. It checks the ID against your visible, active child sessions on each open. If there is no valid ID (including older bots, moved or archived chats), it adopts the first session by stable ID, not by recent activity. Restoring a previous chat doesn't displace its replacement.
- With no visible chat, Pi creates one private session if your role allows it. **Pause automatic chat creation** stops this shortcut from making sessions. It doesn't interrupt existing sessions or disable Pi's other ways to start one. If the shortcut can't create a session, it opens details instead.

The artwork is bundled locally; see [Bloub credits](bloub/README.md). Bots uses Pi's model providers and works without Tasks or messaging accounts. If the optional Chat SDK plugin is installed, owners can pair a Telegram DM in Bot details. These chats appear in history but are never eligible for the primary chat.

## Review in an isolated Pi

1. Create a bot in the sidebar. Expect one contact above the places tree, no second row or session tree, and a focused Pi composer. Send a message and note the session address.
2. From the contact's menu choose **New… → Session** and send a different message. Open **Bot details** and follow each history link. Expect separate transcripts and the same job.
3. Reload the second session and select the contact. Expect the first address and transcript. Repeat from the phone drawer. Check that editing the job and character persists and that the menu still opens Pi's workspace settings.
4. In a disposable home, create two bots with the same name. Check **Bot details** for distinct paths under `~/Bots`. Have one write a file, then ask a new chat under that bot to read it. Reopen the first chat and check **Where it works**.
5. Choose an existing local folder during creation. Verify the first chat starts there. On an older bot, switch folders from **Bot details**. Expect the primary chat's address and transcript to stay the same, a new chat to use the chosen path, and an older secondary chat to keep its original path.
