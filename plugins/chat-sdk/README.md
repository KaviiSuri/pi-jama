# Telegram for Bots

**Bot details → Telegram → Connect bot** links a dedicated Telegram bot to this Pi bot. The paired private chat can trigger the same model and tools as the Pi owner, including access to files outside the bot’s working folder. Anyone controlling that Telegram account has that access. Telegram bot chats are not end-to-end encrypted. Pair only your own account.

Enter the BotFather token in the password field, never in a Pi conversation. Pi verifies it with `getMe` and stores it in its native vault, bound to a Telegram thing in the bot workspace. No public endpoint is needed. Use a bot with no other poller or webhook; Pi never deletes an existing webhook.

1. Send the one-time `/start …` command shown in Pi directly to the Telegram bot within ten minutes. A group or a first unsolicited message cannot claim the connection.
2. Return to Pi, check the Telegram user ID and approve your account. If you did not send the command, or it expired, reset pairing.
3. Send a text message. The reply appears in Telegram, and the native session appears in **Chat history**. `/new` leaves that session in history and starts another on the next message. The sidebar still opens your separate primary chat.

**Pause** stops polling and delivery, not a tool already running. Resume can process Telegram’s queued messages. **Reset pairing** revokes the old sender and drops the session link. **Disconnect** removes the local credential and connection, not the native chats. To revoke the credential at Telegram, use @BotFather. **Retry** resumes a stopped connection after you fix the network, vault or model. Replace a revoked token by disconnecting and reconnecting.

## What travels

The Vercel Chat SDK Telegram adapter handles message parsing, addressing, typing and splitting. Pi drives `getUpdates` one update at a time so the provider cannot acknowledge a message before Pi commits its target. Each connection has its own durable cursor and one approved user/chat ID. It accepts text, photos, documents and Ogg voice notes in private messages. Groups, business messages, topics, edits and approvals are not supported. Up to 100 connections per Pi.

Attachments are limited to **8 MiB each**. Pi takes the largest photo, treats each album item separately and keeps the caption with the attachment. A caption never runs `/new` or pairs an account. If a download fails, resend the attachment. Send videos, music and other unsupported media as documents instead.

Like files attached in Pi, uploads stay in the session’s uploads folder on This device after `/new` or disconnect. These folders separate chats, not tool permissions. Pi can include file contents and photos in model input. Voice notes arrive as audio files. This version has no configured transcription service and the bridge never sends audio to one. Type the request if you want a text answer.

Text goes through `SessionControl`; attachments use the session worker’s native file mention and harness submission. Both use a stable request ID. Only a final answer attributed to that specific Telegram input goes back. No transcript is copied. The session inherits the bot defaults; without a configured model it uses the same first available model as Bots. The primary-chat exclusion stays with the session through archive, restore and disconnect. An interrupted workspace creation leaves automatic adoption disabled for that bot rather than risk selecting an unmarked child. Saved primary chats still open.

Telegram keeps updates for up to 24 hours. Pi checkpoints before posting because Telegram has no idempotent send. An interrupted delivery may be missing or partial; retry does not resend it. Read the answer in Pi. No automatic forwarding of later Pi messages.

## Answer an Inbox question

**Off by default, including existing pairings.** After pairing, choose **Bot details → Telegram → Allow replies as me**. This authorizes the displayed Telegram user to read new ordinary questions from that chat and answer as the Pi owner. Telegram bot chats are not end-to-end encrypted. Choose **Turn off Inbox replies** to revoke this permission. Resetting the pairing revokes it too. Re-enabling never revives old buttons or publishes questions from before opt-in.

A question from your paired Telegram turn can appear in that same private chat. Tap a button or use Telegram’s **Reply** on that exact card. For choices, type the full label with matching capitalization. For a written question, reply with one line. A normal message, even “yes”, starts a regular turn and does not answer a card. Never type a secret in Telegram.

Only native Inbox questions (`kavii.inbox.ask`) qualify. Tool permissions, access grants, elevation and renewal, credential entry, secret requests, task or merge approvals and all other native request types stay in Pi. A choice on an ordinary question cannot complete a privileged request. The bridge sends the question and button labels, not the rationale or folded details. It screens for credential terms and common key formats, but cannot recognize every secret in arbitrary prose. Keep sensitive work in Pi. Neither shared adapter receives cards.

The bridge checks the originating input and conversation, then uses the paired owner’s native request permissions for reading and answering. The Inbox delivers the answer to the asking conversation, including a subagent. For a nested question, the bridge follows the exact answer submission to its child result, submits that result once to the original parent conversation, and replies to the original Telegram message with the parent’s final answer. It does not send the child transcript. This requires a completed, waited subagent spawn (`wait: true`) within the original Telegram turn. The parent sees the result from the child, not from you. The bridge checks the native submission and its delivery task before resuming the parent. It skips active tasks, ordinary non-waiting spawns that report on their own, one-shot or schema-based spawns, and results already reported. If another input intervened, the child asked after the parent finished, the result takes longer than ten minutes or the submission IDs do not match, continue in Pi. These checks can keep follow-ups to concurrent decisions in Pi even when the decisions themselves succeed.

Pi keeps the native answers. The bridge keeps metadata for the last 100 accepted answers per connection, including Pi owner, Telegram user and bot, request, session, message and update IDs, consent generation and time. It stores no answer content or credentials in this history.

Cards refresh between turns and polls (a long poll can take 20 seconds). The bridge tracks at most 100 pending cards per connection. It checks up to 100 recent entries per conversation for the sender. If it cannot trace the input, use Pi. Answering in Pi also closes the Telegram card on the next refresh. Pause invalidates buttons, then resume refreshes outstanding questions. Reset, disconnect and `/new` discard the bindings. Old messages can remain visible if Telegram cannot be reached or access is revoked. A failed post may leave a question available only in Pi.

## Install the Telegram dependencies

The repository install does not install Chat SDK’s packages. From the repository root, run `npm ci --prefix plugins/chat-sdk --omit=dev --ignore-scripts --no-audit --no-fund` before loading this plugin. Repeat when its lockfile changes. Pi Roam supplies the host API.

## Offline review

Run from the repository root with Node 26.15.1:

```sh
npm ci
npm ci --prefix plugins/chat-sdk --omit=dev --ignore-scripts --no-audit --no-fund
node_modules/.bin/tsc -p plugins/chat-sdk
node_modules/.bin/biome check plugins/chat-sdk
(cd plugins/chat-sdk && node --import @earendil-works/pi-roam/v1/testing/register --test --test-force-exit test/*.test.ts)
```

The test loads Bots, Inbox and Chat SDK in an isolated Pi, uses a scripted model and replaces Telegram HTTP with local fixtures. It needs no credentials. Check these results:

- Simultaneous connections to the same Telegram bot yield one route. A viewer cannot manage it. Pre-approval messages create no session.
- Pausing after a native submission and then retrying yields one answer. A Pi-only turn stays local. Restart continues the same session. Archiving and restoring it never makes it primary.
- A second bot with the same Telegram user and message numbers gets its own session. `/new` starts fresh. A lost send confirmation never reposts the answer. Disconnect makes the vault reference unusable.
- The decision fixture checks default-off behavior, opts in, opens concurrent questions and a child question, then restarts Pi. Only the paired sender can answer. Check that replay, an unrelated Pi question in the same session, credential text, an ambiguous choice and a button queued across pause cannot answer. The child receives the answer. The parent receives the child result, then Telegram user 22 gets exactly one final parent reply to message 21. Two private questions in that same session stay local. Disabling, re-enabling and re-pairing all reject replay. The test also pauses delivery after a native answer, then checks four separate cases: an intervening parent input, a child input, disabling the relay and resetting the pairing. None should send a follow-up. Replaying a successful result produces no second subagent report. The Inbox suite also upgrades a pending v1 row with no Chat SDK installed. `test/decisions.test.ts` also checks expiry and mismatched cards.
- The transport tests reject non-DMs, split Unicode replies, and check that request errors do not contain the bot URL or response body.

- Check the media fixtures: an unpaired and a wrong sender trigger no downloads. An unavailable file and an unsupported video get Telegram notices, then the next three messages produce native Upload chips for `notes.txt`, `photo.jpg` and `voice.ogg` in the new session. The caption stays with the file. The voice reply says there is no transcript.
- The storage tests check that duplicate deliveries reuse one file, other sessions have separate copies, and failed writes leave no temporary files. Transport checks cover oversized and truncated responses and unsafe Telegram download paths.

## Slack and Discord: offline routing only

There is no live connection or setup screen. Only the tests import the router. It never opens a Pi session, contacts a platform or sends a reply.

**Why shared execution stays off:** In a temporary isolated Pi test with Memory installed, a scripted model saw a marker from the private bot job and the memory namespace in its input. Its `read` call returned a second marker from a synthetic file in the test home outside `Bots/Echo`. The external session used by Telegram is an owner session. A separate thread ID and a speaker allowlist cannot make it safe for other people. Before enabling shared execution, repeat that probe against a separate restricted runtime and verify the actual model input and callable tools exclude private instructions, memory, credentials and file access.

Run the offline review commands above. The five shared routing tests in `test/shared.test.ts` check:

- Slack Socket Mode and Discord Gateway fixtures map a starter and replies to the same thread. A Discord parent-channel reply alone does not join it. Other accounts, workspaces, channels, roots and platforms stay separate.
- The first mention requests access. Approval does not replay it. Mention again to start, then approved speakers may follow up without a mention. Context includes only visible, approved messages from that thread, with speaker IDs.
- Reconnecting from a copy of the in-memory checkpoint suppresses retries. Revocation invalidates prior plans, closes the active thread and requires a new mention.

Fixtures supply trusted connection and channel metadata and a chronological, permission-checked history prefix. The router does not verify platform permissions or fetch history. Its checkpoint keeps IDs and access state, not text. It has no disk persistence, retention limits or delivery guarantees. Do not wire it to a live feed.
