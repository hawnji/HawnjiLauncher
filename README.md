# MGLP

Multigame Launcher Platform: a Windows app that installs, updates and starts Hawnji's games and software from one place.

- **Three categories**: browser games, PC games and software
- **A page for each title** with artwork, screenshots, a breakdown of what's inside and the latest release notes
- **Install and update from GitHub**: the newest release is downloaded, checked against GitHub's SHA-256 fingerprint and unpacked. The old copy stays until the new one is ready.
- **Browser games** open in their own window, or in your web browser from the **Manage** menu

## Run it

Needs [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npm start
```

`npm test` runs the tests. `npm run dist` builds the Windows installer into `dist/`. GitHub Actions does both on Windows for every push and keeps the installer under **Artifacts**.

## Add a game or program

Add an entry to `catalog/catalog.json` and its pictures to `catalog/images/`. The launcher reads the catalog from this repository's default branch when it starts, so players see the new title without updating the launcher.

| Field | What it is |
|---|---|
| `id` | Short name with lowercase letters, digits and dashes. Don't change it later: it is also the install folder. |
| `category` | `browser`, `pc` or `software` |
| `title`, `tagline`, `about` | The texts on its page |
| `facts` | Pairs for "What's inside", such as `["Players", "2 to 4"]` |
| `hero` | The wide picture at the top, 16:9 |
| `screenshots` | A list of pictures, or `[]` |
| `repo` | Its GitHub repository |
| `url` | Browser games: its GitHub Pages address |
| `asset` | PC games and software: a pattern that matches the Windows file in the release, a `.zip` or a single `.exe` |
| `exe` | For a zip: the program to start, with its folder inside the zip |

The repository must be public, because players download without a GitHub account. For safety the launcher only accepts repositories and pages that belong to `hawnji`.

An update is offered when the newest release has a different tag than the installed one. Drafts and pre-releases are ignored.
