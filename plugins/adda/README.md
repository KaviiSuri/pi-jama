# Adda

Chat with people in Pi Roam without a model provider, repository or other pi-jama plugins. Install the unpacked plugin directory (the one containing `plugin.json`) in a disposable Pi Roam 1.12 plugin directory. Open Adda from Home, create a channel and use Share to invite a participant. Viewers can read but cannot post. Native workspace inheritance applies.

## Why a channel log?

A temporary stock Pi probe exchanged people-directed messages with retry deduplication. But adding 100 discussion sessions created 100 agents and 100 extra rows on the children feed used by Coding (101 rows total, 31,022 JSON bytes). Creating them serially with one post each took 20.34 seconds on the test machine. This measured the feed, not rendered sidebar performance.

Instead each channel is a workspace with one fixed Messages thing. A transaction appends each post once per channel, authenticated author and request ID. The client watches the latest 50 posts and pages back by ID. No session or second transcript is created.

## Check

With repository dependencies installed and Node 26.15.1, run `npm test` here. Run `npm pack` and extract the archive outside the repo to smoke-test the standalone plugin. From Home, send a message, reopen Adda, then check the channel drawer and send again at phone width.
