# obsidian-file-organizer

Obsidian plugin for automatic rule-based file organization.

## Rules

- **Organization runs on startup and every 24 hours.** It moves the user's files, so any change to the rules engine or the excluded-folder checks risks misfiling a real vault. Reason it through before changing either.
- The rules engine is `organizer.ts`. Keep it free of Obsidian imports so the tests can run without the app.
- `dist/` is build output and gitignored. Never hand-edit it.
- Never write a vault path or name in this repository, or add a script that copies to a vault.
- The plugin supports only the Obsidian version in `minAppVersion` and later, on desktop and mobile. Check the API changelog before raising it.

## Verification

```bash
npm test            # rules engine
npm run lint        # Obsidian's own plugin rules
npm run build       # typecheck + build into dist/; never touches a vault
```

`npm run dev` rebuilds `dist/` when a source file, the manifest or the styles change. All commands need Node 22.18 or later.

## Installing a build

1. Always ask which Obsidian vault to use. Don't assume one or reuse an earlier answer.
2. Copy `main.js`, `manifest.json` and `styles.css` from `dist/` to `<vault>/.obsidian/plugins/file-organizer/`. Never touch `data.json` there.
3. **Reload Obsidian** (Cmd+Option+I for the console) and check for errors. A build that succeeds proves nothing about runtime behaviour in the app.

## Releasing

1. `npm version <version> --no-git-tag-version` updates `package.json`, `manifest.json` and `versions.json`.
2. After a clean build, attach `dist/main.js`, `dist/manifest.json` and `dist/styles.css` to the GitHub release. Never attach files from the repository root, where an old `main.js` can remain.
