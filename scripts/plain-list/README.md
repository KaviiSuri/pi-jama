# PlainList: opening or enlarging a 101-row transcript hits React #185

## Upstream report (not submitted)

Pi Roam 1.12.0 (npm latest when tested), Ardia on macOS. Mount the production `PlainList` at the end with 101 rows including the edge, 16 CSS pixels per row, in a 900px-high pane. No server history, earlier pages or streaming required. Expect the last row to stay visible. Instead React reports maximum update depth exceeded. Opening at 600px and resizing to 900px also fails. This reproduces the reported failure mode, not the original private conversation.

In `plugins/transcript/list/plain-list.tsx`, the end-owner fill check counts 90 + 10 rows at `s.from = 11`. But `drawFrom(1)` clears the cut, so the next layout counts 101, trims to 30 and starts filling again. Compare the length against the **effective** cut (`next <= 1 ? 0 : next`) before expanding. The [upstream source](https://github.com/earendil-works/pi/blob/fb582c9f461a7b5711aff99d59de29aff4d0be96/apps/roam/plugins/transcript/list/plain-list.tsx) still has both conditions; only the released version was run.

## What to do locally

Shorten the window before opening the transcript and keep it short while reading. No supported plugin override found: `pi.transcript` is built in. Do not replace it or edit the application, managed runtime, caches or normal Pi. The guard here is a **disposable experiment**, not a supported deployment. Wait for an upstream release for regular use. Rerun the stock repro on upgrade; delete the guard once both opening and resize pass along with the controls. Never bump the version check to bypass refusal.

The installed and npm 1.12.0 list sources matched byte for byte. `dist/plugins/transcript` has no compiled PlainList. The web facet loads `transcript-view.tsx`, which imports the TSX list. Adding a synthetic mount to the copied `web.tsx` and restarting the copied CLI actually exposed the mount in the browser. Changing just the copied list then changed the result, and reverting it restored the crash with the same Pi data directory.

## Disposable reproduction

From the checkout with dependencies installed, use Node 26.15.1+ (absolute path without spaces), a free loopback port 51787, and a fresh private directory. Never append the fixture to a real installation. The fixture exposes a test-only global.

```bash
d=$(mktemp -d /tmp/pi185.XXXXXX) || exit 1
cp -R node_modules "$d/" || exit 1
pkg="$d/node_modules/@earendil-works/pi-roam"
web="$pkg/plugins/transcript/web.tsx"
# Refuse a linked package or web file before appending the test-only mount.
[ "$(realpath "$web")" = "$(realpath "$d")/node_modules/@earendil-works/pi-roam/plugins/transcript/web.tsx" ] || exit 1
cat scripts/plain-list/fixture.tsx.txt >> "$web" || exit 1
pi_test() { env -i HOME="$HOME" PATH="$PATH" node "$pkg/dist/pi-roam.js" "$@" --dir "$d/state"; }
pi_test start --host 127.0.0.1 --port 51787
```

Open the private one-time link in Ardia, then run `ardia browse script --close < scripts/plain-list/check.ardia`. The output arrays give viewport height, content height, scroll offset, DOM row count (including the edge), and first non-edge key. Stop with `pi_test stop`. Run `node scripts/plain-list/guard.mjs apply "$d"` twice, restart with the same start command, repeat the browser check and stop. Repeat with `rollback` instead of `apply`. Both second invocations should report no change. Discard the temporary directory after stopping.

| Case | Stock | Guard | Rollback |
| --- | --- | --- | --- |
| 100 / 900px | 100 DOM rows | 100 | 100 |
| 101 / 900px | #185 | 91 | #185 |
| 102 / 900px | 101 DOM rows | 101 | 101 |
| 101 / 600px | 81 DOM rows | 81 | 81 |
| Resize 600 → 900px | #185 | 91 | #185 |

With the guard, scrolling up restored key 1 from key 11. Appending while reading kept scrollTop at 200px. After returning to the end, another append kept the last row visible (716 + 900 = 1616px). On crash the script uses 102 rows for the scrolling checks. The script uses synthetic scroll and wheel events, not a physical gesture.

Also verified: rollback restored the file byte for byte. Changing the disposable manifest version to 1.13.0 or adding a comment to stock list source caused refusal before writes. Use only on a stopped copy; no startup hook runs this automatically.
