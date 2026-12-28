# File Organizer

> **⚠️ Disclaimer:** This plugin was built with AI coding agents. Use at your own risk and back up your vault.

Automatically organize files in Obsidian by tags, file types, and filename patterns.

## Features

- **Multiple matching criteria**: Tags (markdown only), file types, filename patterns, or combinations
- **Automatic organization**: On startup and/or every 24 hours
- **Review before moving**: See every planned move and uncheck the ones you don't want
- **Excluded folders**: Protect specific directories from organization
- **Safe**: Never deletes or overwrites files
- **Quiet**: Runs in the background and notifies you only when files move or can't be moved

## Installation

Requires Obsidian 1.16 or later.

1. Download `main.js`, `manifest.json` and `styles.css` from releases
2. Create folder: `.obsidian/plugins/file-organizer/`
3. Copy files into folder
4. Restart Obsidian
5. Enable in Settings → Community Plugins

## Usage

### Create Rules

Go to Settings → File Organizer and select **+** next to Rules. Open a rule to edit it. The page previews which files it would move.

**Example rules:**
- Move all files with `#archive` tag → `Archive/` folder
- Move all `png` files with "Screenshot" in name → `Attachments/Screenshots/`
- Move all `pdf` files → `Documents/`

Each rule can use:
- **Tag** (with or without `#`, markdown files only)
- **File type** (`png`, `pdf`, `md`, etc.)
- **Name contains** (matches anywhere in the filename)
- **Target folder** (required)

Leave a condition empty to ignore it. When several are filled in, a file must match all of them. A rule without a target folder is off.

Drag rules to reorder them. If a file matches several rules, the first one wins.

### Organization Options

- **Review moves**: Checks all files and lists the planned moves for you to confirm. Also available as the command "Organize files now"
- **Run when Obsidian opens** and **Run every 24 hours**: Move files without asking. They check files changed since the last run, or all files after you change the rules or excluded folders
- **Log moves in the daily note**: Adds a list of moved files to today's note. Off by default. If today's note doesn't exist, the log is skipped and no note is created

Automatic runs can miss a file you add to the vault with an old modification date. Use **Review moves** to pick it up.

### Excluded Folders

Add folders to exclude (e.g., `Templates`). Files in excluded folders are never moved. Upper and lower case are treated the same.

## How It Works

1. The plugin checks files against your rules, from top to bottom
2. It moves each match to the target folder of its first matching rule
3. Obsidian updates links to moved files, following your setting in Files and links
4. A notification tells how many files moved, and how many stayed because the name was taken

## Tag Detection

Works with frontmatter and inline tags:

```yaml
---
tags: archive
---
```

```markdown
This note #archive
```

Both formats are supported. Nested tags such as `#archive/2025` need their own rule.

## Safety

- Never deletes files. Note content changes only when Obsidian updates links and when moves are logged in the daily note
- Won't overwrite existing files
- Skips files already in target folder
- Creates folders if they don't exist

## Development

Needs Node 22.18 or later.

```bash
npm install
npm test
npm run lint
npm run build    # writes the plugin to dist/
npm run dev      # same, and rebuilds when a file changes
```

Builds never write to a vault. To try one, copy the files from `dist/` to `<vault>/.obsidian/plugins/file-organizer/` and reload Obsidian. Leave `data.json` in that folder alone: it holds your settings.

To release, run `npm version <version> --no-git-tag-version`, then `npm run build`, and attach the files in `dist/` to the GitHub release.

## License

MIT © 2026 Jani Laatunen
