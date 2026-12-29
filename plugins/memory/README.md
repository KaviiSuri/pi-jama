# Memory

Open **Memory** in Coding. The Wall groups your lines by bot or project, with global notes under About me. Open Details and history for the source session ID, reason, revisions and longer text. Change edits both summary and details. Pin gives a line priority and protects it from agent edits. Archive hides it from agents but keeps its history. Timeline can undo the latest change to each line, including archiving and settling. Still true? uses the age of the underlying claim, not a pin or undo date.

For **permanent deletion**, open Details and history on the Wall or on an archived entry in Timeline. Choose Delete permanently and confirm. Pending alternatives appear in the warning. This removes the note, all revisions, pending and settled alternatives, usage stats and search results from the active vault. There is no Undo. It does not erase the original SQLite file, migration snapshot, separate backups, previous chat context or independent copies in Documents.md. Retire those backups separately when safe. Do not restore an old backup without reapplying deletions.

Map connects names from lines such as `**Mira** (person): orders tea.` with other mentions.

In a private chat say, for example, “Remember for this project that we use SQLite for fixtures.” Ask about fixtures in a fresh session of the same coding project. A session in a different project should not get that line. Global preferences follow you across projects. The agent learns in its current turn, so capture depends on it actually using the tools. Only trust confirmed writes.

## Private bot chats

When Bots is installed, each bot gets its own memory across private chats. The first saved line adds a **Bot · name · short ID** group to the Wall. Rename the bot or change its working folder and the group follows it. Two bots called Scout can use the same folder without sharing memories. Their files in that folder are still shared.

Try “Remember that our hikes should pass a waterfall” in one bot, then ask about hikes in a new chat with that bot. Check that the other Scout does not recall the rule. Global preferences are available but read-only in bots. Edit them under **About me** or in a private non-bot chat. Memory does not import transcripts or move existing project or global entries.

## What goes into a turn

There is one memory section. Its policy and summaries share 3,900 characters. Pins come first, followed by local FTS5/BM25 matches for the latest message, then project before global, revisions, date and importance. A successful agent read records the count and last read time across restarts, migration and rollback. Neither affects rank or revisions. Try as a message previews the keyword matches, not the entire catalog. Search and read supply details on demand. Turning off search stops the section. Disable all six tools to turn off agent access.

An identical normalized summary with matching details reuses its ID. A different claim on the same stable kebab-case topic or a duplicate summary with different details goes to To settle. Neither side is suggested while pending. Agent reads and history requests refuse disputed IDs. Pinning preserves the question. Use To settle before confirming, editing, archiving or undoing. One proposed alternative per record can wait there. A second proposal is refused. Explicit corrections use update with the record ID, revision and a reason. Different wording without a common topic can evade detection. There's no semantic classifier, external inference, model download, paid service or network fallback. The current chat model still sees what the plugin supplies.

## Private files

Only an admitted owner can use the page. Each agent call checks Work on This device and requires exactly one verified reader, including inherited access. The server picks that person's directory and the nearest bot workspace ID (`bot:<id>`), otherwise the nearest coding project ID, never a checkout path. The tools call either local scope `project`. A bot takes precedence even inside a coding project. Shared sessions get no memory. Sharing a previously private chat cannot retract earlier context, tool results or messages.

Under Pi's data directory, `kavii-memory-<hex of UTF-8 person ID>.private/Memory.md` is authoritative. This is plain text, not encrypted. Never save secrets. The directory is created with mode 0700 and the file with 0600. Each Markdown bullet is a quoted summary with indented JSON metadata and details. The other sections preserve revisions, pending claims and settled alternatives for Undo. Edit through the page or tools, not by hand. The plugin rebuilds an in-memory SQLite index on open, then atomically replaces the ledger on change. This favors small personal collections: each operation reads the whole ledger. A crash can leave a `.private.lock` directory. Only remove an empty stale lock after stopping Pi and verifying no writer is running.

To opt into document search, copy only the passages you want available across your private chats into `Documents.md` next to `Memory.md`, one passage per line, at most 2 MB total. Ask the agent to search with `doc:harvest`. Results include the filename and line. This is a global opt-in, not project-specific. Remove the file to opt out. No folder crawl, outside links, Obsidian installation or document service. Masking is best effort.

## Source and maintenance

Based on [SuperDAO vault-memory at 908adc502d54bd1f9b00f56f9bd892443086f837](https://github.com/T3-Venture-Labs-Limited/pi-roam-plugins/tree/908adc502d54bd1f9b00f56f9bd892443086f837/vault-memory). Its code is MIT, see `LICENSE`. The unmodified page, parser, owner schema, messages, web facet and world tests were imported in `a897b1d`. The local patch also takes the upstream conversation reader, masking and selected parser/masking tests. It keeps the `kavii.memory` page, tool identities, permissions and revision model. The desk and storage adapter replace the upstream single-vault writer, external picking, lookup, profile and background services. No second plugin is installed.

To update, start from a clean review branch. Fetch the upstream Git repository to a separate directory. Inspect the upstream diff before applying it. From the local repository root, with `UP` the upstream checkout and `NEW` a reviewed commit:

```sh
OLD=908adc502d54bd1f9b00f56f9bd892443086f837
git -C "$UP" diff "$OLD" "$NEW" -- vault-memory/{LICENSE,page,messages.ts,origin.ts,own.ts,web-plugin.ts,web.tsx,notes.ts,conversations.ts,masking.ts,test/world.test.ts} > /tmp/memory-update.patch
git apply --directory=plugins/memory -p2 --reject /tmp/memory-update.patch
```

Resolve rejects against the local adapters. Review changes to `test/notes.test.ts` and `test/fakes.ts` upstream and port applicable cases into `upstream.test.ts`. Do not copy the upstream manifest, secrets, environment, server or worker. Update the pin. Run with Node 26.15.1:

```sh
node --test plugins/memory/*.test.ts plugins/memory/test/world.test.ts
node_modules/.bin/tsc --noEmit -p plugins/memory
node_modules/.bin/biome check plugins/memory
node_modules/.bin/pi-roam plugin check plugins/memory
```

For a disposable UI check, create a fresh `mktemp -d`, symlink this plugin into its `plugins/memory`, and start `node_modules/.bin/pi-roam --dir "$TEMP" --port 0`. Use the one-time owner link locally, then open `/?app=pi.coding.app`. Add and edit a synthetic line. Verify the change in a fresh page, Undo in Timeline, and confirm the old wording returns. Check the four tabs on desktop and phone. Stop with `node_modules/.bin/pi-roam stop --dir "$TEMP"`.

## Deployment and rollback

After approval, review the live checkout for unrelated changes before using `bin/pi-roam apply`: it applies other pending plugins too. Integrate only the reviewed `plugins/memory` changes, with no second source for this plugin. Before switching, stop Pi with `bin/pi-roam stop` and back up all `kavii-memory-*` files including any SQLite sidecars in its data directory to a private location. Start with `bin/pi-roam start` to load the new source. Alternatively, after a stopped backup and restart on the prior version, use `bin/pi-roam apply` when the plugin diff is clean. Don't mix old and new writers.

First access (including the sidebar) stages a SQLite snapshot in `backup.sqlite`, migrates a separate copy, round-trips Markdown through a rebuilt index, then renames the stage and writes a `.migrated` marker. The original SQLite remains untouched. Further calls ignore it, even after deletion of a line. Missing marked vaults fail closed. Check counts, a prior revision and an archived record before resuming normal use.

For rollback after any writes, settle outstanding questions first. Stop Pi and back up the entire current set. For each migrated person, run the following with this version still checked out and `BASE` the absolute path ending in `kavii-memory-<hex>`:

```sh
umask 077
node plugins/memory/export-sqlite.ts "$BASE.private/Memory.md" "$BASE.fresh.sqlite"
```

Verify the new file before switching. Move the original SQLite and any `-wal`, `-shm` and `-journal` files, `.private` directory and `.migrated` marker together into the private rollback backup. Rename the fresh file to `$BASE.sqlite`. Restore the previous plugin files from the pre-deploy checkout and run `bin/pi-roam start`. Confirm a new session sees the latest active revision and not forgotten notes. Keep the backup: the old page cannot show settlement metadata or opted-in documents. Without post-switch writes, restoring the stopped pre-deploy backup is sufficient. Never restore an older database over newer changes or leave a stale Markdown directory active for a later upgrade.
