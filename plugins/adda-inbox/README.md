# Adda in Inbox

Install `kavii.adda-inbox` alongside `kavii.adda` and `kavii.inbox`. Open **Inbox → Projects → All**. Mentions and replies to followed threads appear below project activity, even with no open requests. Select a thread to open the earliest pending message in the displayed window. Reading happens in Adda, not in Inbox.

**Later** folds the thread for this person and room in this browser. Expand **Later** and choose **Restore** to bring it back. A newer pending reply also brings it back. Only thread and reply IDs are saved, not names, message text or approval state.

The adapter reads the existing live notices for each accessible channel, one-to-one DM and group DM only while this view is mounted. It does not load transcripts, create requests or add to badges. The existing Adda window shows up to 51 notices per room. At that limit counts are marked partial. Read pending updates in Adda to reveal more. Group DMs show only replies to threads the reader followed. The live private roster and Log permission are both required; administrative visibility alone is not enough.
