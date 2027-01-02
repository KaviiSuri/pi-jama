# Adda

Chat with people in Pi Roam without a model provider, repository or other pi-jama plugins. Install the unpacked plugin directory (the one containing `plugin.json`) in a disposable Pi Roam 1.12 plugin directory. Open Adda from Home, create a channel and use Share to invite a participant. Viewers can read but cannot post. Native workspace inheritance applies.

## Edit or delete a message

In live chat, use **Edit message** or **Delete message** on your own posts and replies. You still need permission to post. Nobody can edit another person’s message or a bot answer. If someone saves a change from another tab first, reopen the message to see that version.

Saving turns mentions into plain text and clears their mention notices. It won’t notify anyone new. Deleting leaves **Message deleted** in the same place, removes the post from pins and keeps replies and links intact. Adda search skips deleted messages. Changes don’t recall text someone already read, copied or sent to another service.

## Linked content and voice

Paste a native Pi link into a post or reply. Adda checks your access to up to three distinct links per message. Open a Markdown document to read or comment, or a Canvas board to view or draw with the board’s own permissions. Sharing a link never grants access. Unsupported or unavailable links stay as text.

**Review widget** shows a warning, not a running widget. **Open widget in Pi** leaves Adda for the native widget, which can run scripts, load external resources and change shared state.

With Voice installed, select the speaker to review one message. **Allow once** checks the original again and makes its text available to Voice’s playback controls. The configured speech service may be external. Cancel to share nothing. No microphone, automatic playback or surrounding conversation is involved.

## Pinned messages

Use the pin beside **Reply** to pin a channel post for everyone who can read it. Open **Pinned messages** in the channel header and select a message to jump to it, even outside the latest 50 posts. **Go to latest messages** returns to live chat.

Anyone who can post can pin or unpin. Viewers can open pins but cannot change them. Each channel holds up to 50 pins. Thread replies and direct messages cannot be pinned. Adda stores the message reference and pin time, not a copy of the text.

## Typing indicators

In channels, readers see who is typing above the message box. Replies show only in the matching thread. Viewers can see the indicator but cannot publish one. **Direct messages do not show or send typing indicators.**

Adda signals only the channel and thread, never draft text. Pi identifies the writer from their signed-in connection. Nothing is stored. The indicator clears after four seconds without edits, or sooner when you erase the draft, send, leave the box, switch rooms or background the page. Disconnecting or losing write access also removes it. Multiple tabs count once.

## Direct messages

In the sidebar, choose **Direct messages → + New message** and select someone listed by Pi in the current channel or space. On a phone, open Channels first. The server checks both people have a role there. Opening the same pair from another space reuses the conversation. The sidebar shows the other person's name as it was when the DM was created. There is no session, agent or second transcript.

A DM has its own private leaf workspace under Pi, separate from the place where you met. Losing access to that place does not revoke a DM. Pi's native access controls on the DM itself still apply. Revoking a participant's DM access ends their live reads and writes. Opening the pair again cannot grant that access back. Pi retries incomplete initial setup through its durable `made` hook; completed grants are checkpointed. The room stays hidden in Adda until both grants finish.

Pi's Private setting still lets inherited Admins in. The workspace title is always “Direct message” at creation. Admins may see workspace and role metadata in Pi. Adda separately checks the original pair before returning any messages, replies, reactions or sidebar entries. This protects content in the app, not from someone who controls the server or its storage. It cannot erase messages a participant already received.

## Group messages

Choose **New message → New group message** and select 2–7 other people from the same channel or space. The same people, in any order and from any shared space, reopen the same group. A different set has its own history. No one-to-one messages are copied. The sidebar label lists the other participants as named at creation. Groups do not support bots, mentions, pins or typing indicators.

The group has its own private workspace and a fixed roster. Access requires both roster membership and Pi permission. A native role alone does not add someone to the group. Pi admins can still see generic workspace and role metadata. Removing a member’s Pi role on the group ends access without deleting history for everyone else. Remaining members use the existing sidebar entry. Reopening from the picker cannot recreate the group or restore a missing role.

Adda records each initial grant attempt before asking Pi for the role. This prevents a retry from undoing a revocation. If Pi stops between these two writes, a missing role needs explicit repair by an administrator; the picker will not grant it.

## Reading and following

The first unread message button jumps to the oldest channel post you have not seen. Adda tracks your own posts as read and keeps out-of-order reads as ranges, so seeing the latest page does not dismiss earlier messages. A row must be visible in the focused tab after scrolling settles to count as read. The other button opens pending mentions and replies to threads you explicitly follow. Both controls are local to the current room. The notification counter shows 50+ above 50. Unfollowing stops future reply notices but keeps existing unread ones.

These are private in-app markers, not push notifications or access grants. Losing access blocks reads, writes and subscriptions immediately. Before a new reply, Adda checks each follower’s current Log access, in batches of at most 16. This costs one native permission lookup per follower and one transaction check per eligible follower. An individual lookup error skips that delivery without blocking the reply. A confirmed denial removes that reader’s follows and pending notices for this room on that delivery. There is no background revocation sweep: if access is restored before a delivery detects the loss, previous follows and notices can still be there.

## Why a channel log?

A temporary stock Pi probe exchanged people-directed messages with retry deduplication. But adding 100 discussion sessions created 100 agents and 100 extra rows on the children feed used by Coding (101 rows total, 31,022 JSON bytes). Creating them serially with one post each took 20.34 seconds on the test machine. This measured the feed, not rendered sidebar performance.

Instead each channel is a workspace with one fixed Messages thing. A transaction appends each post once per channel, authenticated author and request ID. The client watches the latest 50 posts and pages back by ID. No session or second transcript is created.

## Check

With repository dependencies installed and Node 26.15.1, run `npm test` here. Run `npm pack` and extract the archive outside the repo to smoke-test the standalone plugin. From Home, send a message, reopen Adda, then check the channel drawer and send again at phone width.

## File attachments

Choose **Attach file** in a post or thread reply. Select one nonempty file up to **512 KiB (524,288 bytes)**. Check the name and size, add an optional caption, then send. **Remove** cancels the selection. Adda reads the file when you send it. It does not share a machine path, generate a public link, preview the file or send file contents to a bot. A caption is ordinary message text.

**Download** requests the bytes from the original conversation using your current access. Only download files you trust. Editing a caption keeps the file. Deleting a message removes its file from Adda, not files on other replies or copies people already saved.

The server saves each file in the same transaction as its message. Pi transfers binary bytes but Chord table columns do not store binary values directly, so a separate table holds base64 text (about one third larger). Message lists receive only the cleaned filename and byte count. The size limit is per file, not a workspace quota. Backups may retain older copies.
