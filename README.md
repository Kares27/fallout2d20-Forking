Fallout 2d20 Forking is a fork of Muttley's Fallout: The Roleplaying Game system for Foundry VTT, with a classic Fallout look. The rules, actor and item types, compendiums, roll commands and journal symbols are the original system's: see its README.


## Install in Foundry VTT 14

Open **Game Systems → Install System** and paste this URL into **Manifest URL**.

```text
https://github.com/Kares27/fallout2d20-Forking/releases/latest/download/system.json
```

Click **Install**. This fork uses the same `fallout` system ID as the original. Back up your worlds before switching. Both versions use the same installation folder.

## Publishing a release

Increase `version` in `system/system.json` and push the changes to `develop`. Run **Actions → Create Release → Run workflow** on that branch. The workflow publishes `system.json` and `fallout.zip` together. The installation URL stays the same across releases.

For a local build, run `npm ci` and `npm run package` with Node.js 24. To publish manually, attach both files from `scratch/release-<version>/` to a stable GitHub release with the matching tag `release-<version>` and mark it as latest.

# License
This community contributed and maintained system for playing [Fallout: The Roleplaying Game](https://www.modiphius.net/pages/fallout-the-roleplaying-game) with the [Foundry VTT](https://foundryvtt.com) virtual tabletop software has been produced with the explicit consent of [Modiphius Entertainment](https://modiphius.net). All copyright assets included in the system are used with the explicit consent of [Modiphius Entertainment](https://modiphius.net). The system developers hold no claims to these underlying copyrighted assets.

Foundry VTT: Limited License Agreement for module development.

# Thanks to
Muttley and the contributors to the [original system](https://github.com/Muttley/foundryvtt-fallout).
@e4g13 for the location die images.
