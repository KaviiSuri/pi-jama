# Skill library

Open **Skill library** in Global. The owner can manage skills on This device. Choose a local Pi project to include its configured folder. This is the project checkout, not a chat's separate worktree.

- **Installed** lists ordinary skill directories with `SKILL.md` in `.pi/skills`, `.agents/skills`, `~/.config/pi/skills` and `~/.agents/skills`, in that order. Shadowing assumes both Skills switches are on. Pi's own Skills settings remain authoritative for mentions and agent access, including nested and linked skills.
- **New skill** needs a folder name and frontmatter description. Edit the manifest or select a supporting text file. Save before moving or copying. Disable moves the folder to `skills-disabled` beside `skills`. Changes to shared folders affect other agents too.
- **Discover** searches skills.sh. **Import** accepts a skills.sh link, a public GitHub repository plus skill name, or an absolute local skill folder. Review every file before installing. The library fetches snapshots directly, without running package installers. Only text files are supported. New scripts have no execute bit.
- **Check for updates** compares the installed files with upstream. Locally edited or unverified installs can be compared but not overwritten. The library reads existing global skills CLI sources but tracks its own snapshots in `.pi-roam-skill.json`, not CLI lockfiles. Replaced and removed trees stay in `~/.agents/.skill-backups/` until you remove them.

Use `@` in chat to mention a skill. The library does not change the composer or add agent write permissions.
