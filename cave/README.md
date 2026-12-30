# The Cave

A private, append-only Markdown journal in Pi Roam. Install this directory separately. Before loading, create `~/.config/pi-cave/vault.json` outside the repository with `folder` (absolute vault path) and `workspace` (private project ID). Create `Morning Pages/` and `Scratch/` in the vault. Never copy the vault or local configuration into this repository.

Open Journal, select Morning Pages or Scratch, choose a date and press Save entry (Cmd+Enter). Browsing never creates files. Drafts live only in the open editor. Refresh after an Obsidian edit. The server checks the original before appending and never replaces an earlier entry. No model or agent tools.

## Writing and browsing

Run `npm ci --legacy-peer-deps --ignore-scripts` here before installing. The editor saves plain Markdown directly. Formatting appears inline. Markdown punctuation returns on the active line. Zen hides navigation. History opens the calendar and streaks. Wiki → Graph shows actual wiki links and backlinks, including references to dated notes. It does not require a remote service.
