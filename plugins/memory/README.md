# Memory

Tell the agent a lasting preference or project decision as you work. For example, “Across projects I prefer short review summaries. Here we use SQLite for test fixtures.” The current agent decides what to save. For something essential, say “Remember this for this project” and ask the agent to confirm the write.

In a fresh session, ask “What should I know about fixtures?” Only sessions in the same Pi coding project should see the SQLite decision. Global preferences follow you between projects. Open **Memory**, choose the scope, and search by summary, details, topic or tag. Pin a note to prioritize it and prevent agent edits. Edit it to correct a mistake or expand History to inspect earlier versions. Agents can archive obsolete notes; you can restore them. Owner deletion removes the note and its history permanently.

## Behavior and limits

Compared with [BB’s official plugin](https://github.com/get-bb/bb/tree/main/plugins/memory), specifically its server, README and bundled memory skill:

- Like BB, the agent learns during its existing turn. It gets a proactive save policy even with an empty store. No background reflection, transcript scanning, embeddings, separate model call or network service. Capture and semantic consolidation depend on the agent following that policy.
- Pi tools replace the CLI. Search and read before writing. A matching normalized summary and identical trimmed details reuse the record. A conflicting summary or stable topic in the same scope requires reading and updating by ID and revision. Wording changes without a shared topic can evade deduplication. The agent can merge details by updating one note and archiving another.
- The policy and catalog share 3,900 characters. Pinned notes come first, then project before global, importance, last full read, update time and topic. The catalog includes up to three tags and shows how many notes were omitted. FTS5 ranks prefix matches with BM25. The public BB server defines access counters and orders by last access but does not increment them in the inspected source. Here each successful agent read increments a local count and timestamp separately, without rewriting the note. Searches, catalog injection and owner review do not count.
- Session ID, reason, kind, tags and importance travel with revisions. Agents can pin on creation or update and inspect previous versions of active notes in scope. Only the owner can unpin, edit pinned notes, review archived history, restore or permanently delete.

## Who can use memory

The server opens a separate local SQLite file for each Pi person ID. The owner page uses the signed-in principal, never an ID from the page. Even a second owner sees a separate library. No BB data, The Cave notes or older unscoped databases are imported.

Every prompt and tool call checks Work on This device and the session audience. Pi’s RolePersons identifies owners and direct grants, including group and thing grants. The server also checks effective workspace access for people with roles elsewhere, catching inherited access. Only a single unambiguous reader qualifies. Pi owners can reach every session, so a guest or second owner makes the audience shared. Unlike BB, shared sessions get **no memory**, even project notes, rather than guessing whose shelf to use. Project scope follows the nearest Pi coding project workspace ID, not the checkout path. Outside projects only global notes are available.

Turn off all six tools to disable agent access. Turning off search also stops prompt summaries. Storage is plain text. Credential and injection checks are best effort. Never store secrets. Your current model receives summaries and requested content. Sharing a previously private conversation or deleting a note cannot retract earlier messages, model context or tool results. Start a fresh chat before sharing.

## Verification

Run node --test plugins/memory/*.test.ts and node_modules/.bin/tsc --noEmit -p plugins/memory from the repository root with the pinned Node version. The integration tests run temporary Pi servers with simulated model responses. They check the policy, tool calls, owner operations and recall across real sessions and projects, not whether a particular model will volunteer a write.

After activation, try the example above without asking for a save. Check both scopes in Memory, then correct the fixture choice in chat. Expect one project note with the correction and its earlier version. Verify pinning prevents agent edits. Unpin, archive through chat and restore from the panel. Delete the test entries and check that fresh sessions no longer recall them.
