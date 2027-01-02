# Adda Tasks

Open **Tasks** beside Follow in a thread. Link an existing task, or write a summary and review the destination and exact text before publishing it as your own reply. The summary starts blank. Anything you type into it, including pasted links, will be visible to the thread’s readers. Neither action starts work.

`DiscussionTasks({workspace}).links` is the live list of `{root, task}` pairs for one room. A caller needs Log read access and, for a DM, membership of its pair. The server filters links by the caller’s native role at each task, the same presence needed for TaskNotes. Retrieve current names separately through RolePlaces. A lost room admission ends the hold; discard its rows. Losing a task role removes that task from the projection. Restoring access restores visibility.

Linking requires Log write and write on the task’s fixed board. A unique `(Log thing, root, task)` key makes retries harmless. Storage contains no text, task title, URL, owner or session. There is no task-side backlink or grant. The optional plugin does not call session-based task creation or change task state.
