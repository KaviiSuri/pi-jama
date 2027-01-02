# Adda Bots

Optional adapter for `kavii.adda` and `kavii.bots` in the same Pi plugin package. There is no watcher, mention trigger or tool. Installing Adda alone does not install the adapter. Use only in a disposable Pi during development.

## Try it

In a disposable Pi, open a live channel as its Pi owner. Post a question and open **Reply**. Use **@ → Ask a bot** alongside the people picker. From the channel composer, pick a posted message first. Choose an existing bot, then check the destination and exact message preview. **Invite once** grants access but sends nothing. Choose **Revoke** to cancel, or **Send to @name** to post one answer in that thread. Text like `@Echo` alone never starts a bot. Your draft stays in the composer.

The short tag beside the bot name distinguishes same-name bots in this thread. It changes in a different thread and grants no authority. The chooser reads the owner's visible Bots only when opened. No bot chooser appears on read-only message links or in another person's composer.

## Choose private context

Only a Pi owner who belongs to a one-to-one DM can use **@** in its live thread composer. Pick a bot, then check one to five posted human messages in this thread. Nothing starts checked, including the original post. Load older replies before opening the picker to include them. **Review** shows the exact prompt and both people who can read the answer. The provider gets Adda’s sender header, the instruction and a list of selected texts. It gets no author metadata or expansions. Names or other sensitive details written inside the messages themselves are still text.

The DM grant adds `selection: {peer, items: [{reply, text}]}`; reply zero explicitly selects the root. Adda verifies both directions of the immutable pair, live log access, thread membership, unique ordered IDs and exact current text at grant, before dispatch and again before publishing. Pi admin rights alone cannot substitute for pair membership. A removed participant or an outsider with access to the fresh child blocks the operation at these checks.

Each DM send uses a new private bot child. The server checks for outside human readers before sending and before publishing, then attempts to remove just that child on success or failure. This is not secure erasure: interruption can leave a transcript, roles can change after dispatch, and the provider may retain its own records. Revocation cannot recall data already sent. There is no implicit conversational continuity.

## One explicit answer

The Pi owner opens `Access` with `{bot}` (an existing bot workspace). `grant({channel, thing, root, name})` binds that owner and bot to a channel's Messages thing and one existing root. The bot name must match the preview at grant and dispatch. Without a selection a DM is never eligible. `invoke({grant})` takes no message, author, session or destination. For a channel it reads the root text, not other posts, replies, attachments or mention expansions. It returns the ID of the attributed reply. Each invitation permits at most one model send. The UI acknowledges the returned reply ID before closing. Once acknowledged, another deliberate invitation can create a new request.

Grants last five minutes in server memory. `revoke({grant})` prevents another send or publication. If the model request already left Pi, revocation cannot recall it. A publication already committing finishes before revocation acknowledges. Restart drops grants, not existing replies or private transcripts. No background process resumes publication.

## Recover a failed delivery

If disconnected, reopen the **same** preview (same bot, thread, selection or handoff and watch) and choose **Invite once**. It checks delivery without contacting the provider. No background retry runs.

- **Retry posting** publishes the saved answer without another model call. Available only while the original grant is still live. Reopening does not extend its five-minute lifetime.
- **View reply** means the server found the existing reply, even if its acknowledgement was lost. No new answer is posted.
- **Review again** returns to the preview when the attempt ended without a usable answer. After a fresh invitation, **Send to model again** explicitly authorizes another model call. The provider may already have processed the first one. Revocation, expiry and restart discard the in-memory answer and grant.

Before provider dispatch the adapter records a server-generated publication key and a digest of the exact preview, underlying message IDs, owner, bot, destination and watch generation. No grant, prompt or answer is stored in this recovery table. Unacknowledged markers persist until the matching delivery is acknowledged. Changing the preview or watch starts a distinct operation. The local receipt lookup uses the same request index as the transactional reply writer. A live retry rechecks access, bot state, content and watch before publication. Concurrent attempts cannot publish twice.

## Isolation boundary

`ExternalChats` excludes the new private session from bot primary selection. Before sending text, the adapter clears its location, disables inherited things (including agent messaging), then allows only the chosen model provider. The provider remains trusted to process the previewed request. The worker persists an empty extension and tool selection on the fresh conversation. It checks the resolved model, tools including nested and deferred calls, prompt sections and location, then returns the exact conversation key. It never changes the primary or global defaults.

The adapter checks channel write access, bot identity, pause and archive state before dispatch and publication. Core stores the bot workspace and real sponsoring person for attribution and retry bookkeeping. Readers see the bot name and `bot: true`, not either ID. No client can submit a bot author via `Log.reply`.

## Regression

From the repository root with Node 26.15.1:

```sh
node --import @earendil-works/pi-roam/v1/testing/register --test plugins/adda-bots/test/server.test.ts
```

The test instruments Pi's scripted provider in a temporary plugin copy. It verifies the actual worker requests, a revoked in-flight answer, an independent primary chat as positive control, isolation after restart, and separate DM selections including a reply without its root. It also checks outsider denial, peer access loss in flight and preservation of unrelated bot children. No external model or real credentials are needed.

## Continue a channel reply

In a live channel thread, use **Follow up** on a bot reply to resume that bot or **Hand off** to ask another. Optionally include one later posted human reply. The provider preview contains the original post, attributed source answer and any selected question. Review, invite once, then send or revoke. Public replies show which bot the owner continued or handed off from. One handoff per lineage: a recipient can answer follow-ups but cannot forward that answer again. This does not apply to DMs.

Continuity comes from replaying checked public messages, not reopening an agent. Native bot children can be edited after a turn and may contain private probes, failed runs or unpublished answers. A fresh restricted worker can prove empty history. It costs a new session per turn and remembers only the published context in the preview, even across restarts. Display tags only narrow choices. The server checks the actual source and destination workspaces, the channel log, thread, content and handoff ancestry, including at publication. No model output triggers the next step.

## When a message changes

An edit can close an open review without clearing your draft. Reopen the review to invite again. Adda checks each reviewed message revision before sending and before publishing, even if someone changes the text back. It won’t publish a late answer or reuse a saved answer against changed context. It can’t recall a request already sent to a provider.

## Watch for a bot

Choose **Follow up → @bot → Watch thread**. This saves the current reply position for just this owner, bot and channel thread. Close the dialog without inviting. Nothing reaches a bot or provider. Unlike the human Follow button, this marker creates no notifications or background subscription.

To resume, choose **Follow up** on that answer again. Optionally include one loaded human reply newer than both the marker and the source answer. Load earlier replies first if needed. The marker survives restart and does not advance when the bot replies. Only explicit confirmation sends the preview. **Unwatch thread** clears the marker and invalidates pending watched invitations, including replies still at the provider. Watching again starts at a new position and cannot reactivate an old ticket.
