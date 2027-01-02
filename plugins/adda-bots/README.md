# Adda Bots

Optional adapter for `kavii.adda` and `kavii.bots` in the same Pi plugin package. There is no watcher, mention trigger or tool. Installing Adda alone does not install the adapter. Use only in a disposable Pi during development.

## Try it

In a disposable Pi, open a live channel as its Pi owner. Post a question and open **Reply**. Use **@ → Ask a bot** alongside the people picker. From the channel composer, pick a posted message first. Choose an existing bot, then check the destination and exact message preview. **Invite once** grants access but sends nothing. Choose **Revoke** to cancel, or **Send to @name** to post one answer in that thread. Text like `@Echo` alone never starts a bot. Your draft stays in the composer.

The short tag beside the bot name distinguishes same-name bots in this thread. It changes in a different thread and grants no authority. The chooser reads the owner's visible Bots only when opened. No bot chooser appears in DMs, read-only message links or another person's composer.

## One explicit answer

The Pi owner opens `Access` with `{bot}` (an existing bot workspace). `grant({channel, thing, root, name})` binds that owner and bot to a channel's Messages thing and one existing root. The bot name must match the preview at grant and dispatch. A DM is never eligible. `invoke({grant})` takes no message, author, session or destination. It reads the root text, not other posts, replies, attachments or mention expansions. It returns the ID of the attributed reply. An accepted invocation consumes the grant. A retry after success returns the same ID; concurrent or uncertain attempts fail closed. A new grant is a new request in a fresh child even for the same root. This does not implement per-thread session reuse or follow-up context.

Grants last five minutes in server memory. `revoke({grant})` prevents another send or publication. If the model request already left Pi, revocation cannot recall it. A publication already committing finishes before revocation acknowledges. Restart drops grants, not existing replies or private transcripts. No background process resumes publication.

## Isolation boundary

`ExternalChats` excludes the new private session from bot primary selection. Before sending text, the adapter clears its location, disables inherited things (including agent messaging), then allows only the chosen model provider. The provider remains trusted to process the public request. The worker persists an empty extension and tool selection on the fresh conversation. It checks the resolved model, tools including nested and deferred calls, prompt sections and location, then returns the exact conversation key. It never changes the primary or global defaults.

The adapter checks channel write access, bot identity, pause and archive state before dispatch and publication. Core stores the bot workspace and real sponsoring person for attribution and retry bookkeeping. Readers see the bot name and `bot: true`, not either ID. No client can submit a bot author via `Log.reply`.

## Regression

From the repository root with Node 26.15.1:

```sh
node --import @earendil-works/pi-roam/v1/testing/register --test plugins/adda-bots/test/server.test.ts
```

The test instruments Pi's scripted provider in a temporary plugin copy. It verifies the actual worker requests, a revoked in-flight answer, an independent primary chat as positive control, and isolation after restart. No external model or real credentials are needed.
