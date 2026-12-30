# Hawnji's Junk

A Windows app that installs, updates and starts Hawnji's games and software from one place.

- **Categories**: browser games, PC games, mobile games and software
- **A page for each title** with artwork, screenshots, a breakdown of what's inside and the latest release notes
- **Install and update from GitHub**: the newest release is downloaded, checked against GitHub's SHA-256 fingerprint and unpacked. The old copy stays until the new one is ready.
- **Browser games** open in their own window, or in your web browser from the **Manage** menu

## Run it

Needs [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npm start
```

`npm test` runs the tests. `npm run dist` builds the Windows installer into `dist/`. GitHub Actions runs the tests on every push. To put out a new version, raise `version` in `package.json` and push to the default branch: the installer is built and checked and published as a release. Nothing is saved as an Actions artifact.

## Web games

The games in `play/` are published at https://hawnji.github.io/HawnjiLauncher/ on every push to the default branch. This needs **Settings > Pages > Source** set to **GitHub Actions** once. To add a game, put its page in `play/games/`, add it to the list in `play/index.html`, and give it a catalog entry with its address.

## Add a game or program

Add an entry to `catalog/catalog.json` and its pictures to `catalog/images/`. The launcher reads the catalog from this repository's default branch when it starts, so players see the new title without updating the launcher. Raise `revision` with each change: a launcher that was built with a newer catalog ignores an older one.

| Field | What it is |
|---|---|
| `id` | Short name with lowercase letters, digits and dashes. Don't change it later: it is also the install folder. |
| `category` | `browser`, `pc`, `mobile` or `software` |
| `status` | Leave it out, or use `development` to show the page without a download. Then only the texts and `hero` are needed, and `repo` can be left out while the code is private. |
| `title`, `tagline`, `about` | The texts on its page |
| `facts` | Pairs for "What's inside", such as `["Players", "2 to 4"]` |
| `hero` | The wide picture at the top, 16:9 |
| `screenshots` | A list of pictures, or `[]` |
| `previews` | `true` when the pictures are renders or designs rather than the running game, so the page calls them "Preview art" |
| `repo` | Its GitHub repository |
| `url` | Browser games: its GitHub Pages address |
| `portrait` | `true` opens a browser game in a tall window, for games made for phones |
| `tag` | Only when several titles share one repository: the exact tag of this title's release, such as `musiqora-v0.2.2`. For an update, publish a new release (not marked as latest) and change the tag here. |
| `setup` | `true` for software that comes with its own installer. The launcher links to its releases on GitHub. |
| `asset` | PC games and software: a pattern that matches the Windows file in the release, a `.zip` or a single `.exe`. Mobile games: the `.apk`. The launcher links to it, since it can't install Android apps. |
| `exe` | For a zip: the program to start, with its folder inside the zip |

The repository must be public, because players download without a GitHub account. For safety the launcher only accepts repositories and pages that belong to `hawnji`.

An update is offered when the newest release has a different tag than the installed one. Drafts and pre-releases are ignored.
