# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[semver](https://semver.org).

## [0.10.0] - 2026-12-20

### Added
- `purge completions zsh|bash|fish` prints a completion script for `purge`
  and `purge-cli`. (#2)
- `purge schedule weekly|monthly|off`, and bare `purge schedule` for
  status: a LaunchAgent that scans and posts a macOS notification when
  pre-checked rows add up to `notifyAbove` GB (new `~/.purgerc` key,
  default 5). It never deletes. Refuses to install from an `npx`,
  `pnpm dlx` or `bunx` copy, or from anything under `~/Library/Caches`
  (which purge's own `caches` group would clean); `off` moves the plist
  to the Trash, and so does a schedule launchd fails to start, so status
  never reports a job that is not loaded. (#7)
- One row per iOS simulator. Simulators whose runtime is no longer
  installed appear in `xcode`, pre-checked; every other one appears in
  `heavy`, unchecked — including simulators simctl marks unavailable for
  another reason (such as a device type the selected Xcode lacks), with
  simctl's reason in the note. A directory under `CoreSimulator/Devices`
  that simctl does not list appears in `heavy` as
  `Simulator <UDID> (not listed by simctl)`. Without Xcode's
  `CoreSimulator/Devices`, the single `Simulator devices` row remains. (#8)
- A new `unclaimed` group: folders in `~/Library/Application Support`,
  `~/Library/Containers`, `~/Library/Group Containers` and hidden `~/.tool`
  directories where 100 MB or more is accounted for by no other group.
  Rows are report-only — sized and listed, never selectable, never
  deleted. Credential folders (`.ssh`, `.gnupg`, `.aws`, `.kube`,
  `.docker`, `.config`) are never measured.
- `editors`: extension versions the editor has already replaced, taken
  only from its own `extensions/.obsolete` list (Cursor, VS Code, VS Code
  Insiders, Windsurf, VSCodium); and `User/workspaceStorage` entries whose
  folder under home no longer exists (unchecked).
- `agents`: Claude Code binaries in `~/.local/share/claude/versions` older
  than the one `~/.local/bin/claude` points at. The linked version and the
  newest are always kept; with no link, none is offered.
- `heavy`: one row per installed Rust (rustup), uv Python, pyenv Python and
  nvm Node toolchain, and `.dmg`/`.pkg`/`.iso`/`.xip` files in
  `~/Downloads`. Unchecked, like every heavy row.
- `browsers`: Chrome Beta and Canary, Chromium and Vivaldi; extension and
  component download caches; the Dawn shader caches; per-site
  `WebStorage/<n>/CacheStorage` (unchecked — the `IndexedDB` beside it is
  never touched).
- `pkg`: npm logs, the old `~/.pnpm-store`, Gradle wrapper downloads, cargo
  git checkouts and registry sources, nvm/pyenv/rbenv downloads, Bundler,
  Ivy, Terraform plugin and kubectl caches, and unpacked single-file .NET
  apps under `~/.net` (unchecked).
- `builds`: `.swc`, `.rollup.cache`, `.expo`, `.nyc_output`,
  `storybook-static`, `.zig-cache`, `.stack-work`, `dist-newstyle`,
  `.ipynb_checkpoints`, `.cxx`, `DerivedData`; and beside their manifest
  `.output`, `coverage`, `.build`, `Pods`, `zig-out`, `_build`.
- `xcode`: tvOS and visionOS device support, the documentation cache, and
  the simulator clones Xcode makes for tests and playgrounds.
- `caches`: downloaded aerial wallpaper videos (unchecked).
- The report ends with a per-group summary — a bar showing pre-checked
  against opt-in bytes — and says how much was found in total and what
  free disk space would be after.
- Review screen: `s` sorts rows by size or path, `page up`/`page down`
  move ten rows, a partly checked group shows how much of it is checked,
  and the footer shows free disk space now and after.
- The run summary shows free disk space before and after.
- The scan status says what it is doing (walking projects, checking known
  paths, `17/350 sized`) instead of `0 sized · 0 B found`.

### Changed
- Sizing a large tree is concurrent: a full scan is about 20% faster and a
  single large tree about 3x on the maintainer's Mac. (#6)
- The walk no longer enters `~/.nvm`, `~/.pyenv`, `~/.rbenv`, `~/.asdf`,
  `~/.cargo/git` or `~/.net`: a `build/` or `dist/` in there belongs to an
  installed runtime or a dependency.
- The review screen's key hint is shorter to make room for `s sort`; `tab`
  and `g`/`G` still work.
- The scheduled check does not measure the `unclaimed` group.

### Fixed
- Rows purge cannot size, such as `~/.Trash` without Full Disk Access, now
  show `?` with a note instead of vanishing; `--json` adds `sizeUnknown`.
  They arrive unchecked with the warning `size unknown — purge cannot see
  inside`, and the note is added beside the scanner's own note rather than
  replacing it. (#5)

## [0.9.0] - 2026-09-20

### Added
- A mascot: a small box-drawing bot that holds a magnifier beside the scan
  line, sweeps junk off the edge beside the delete progress bar, and idles
  (and blinks) next to the wordmark on the review screen. The review
  screen's header stays three rows, so the list keeps every row it had.
  Drawn only on a terminal at least 60 columns wide, never in `--json` or
  piped output; `"mascot": false` in `~/.purgerc` turns it off.

## [0.8.2] - 2026-09-15

### Added
- Electron app caches: per-partition Chromium profiles under
  `<App>/Partitions/<name>/` (Microsoft Teams, Postman, some Slack builds)
  are judged by the same `Cache` + `Code Cache` signature and offered as
  `<App> <name> Cache`, `Code Cache`, `GPUCache` and the Dawn shader caches.
  `Local Storage`, `IndexedDB`, `Session Storage` and `Service Worker` are
  never touched, as before. (#9, thanks @nightcityblade)
- The report and the review screen say how many candidates `--min-size`
  hid and how much they add up to — `312 items under 10 MB hidden (1.2 GB)
  · --min-size 0 shows them` — so a short list is no longer mistaken for a
  clean disk. (#10, thanks @nightcityblade)

## [0.8.1] - 2026-09-12

### Changed
- Release workflow: the Homebrew bump job waits up to 20 minutes for npm's
  CDN to serve a freshly published tarball (v0.8.0 took over ten), strips
  stray whitespace from the tap token and re-masks it, refuses a secret
  that is not shaped like a GitHub token with a plain message, and can be
  run by hand via `workflow_dispatch` for an already-published version.
  No code changes.

## [0.8.0] - 2026-09-12

### Added
- `--trash` (or `"trash": true` in `~/.purgerc`): every item is moved into
  `~/.Trash` with a rename instead of deleted. Instant, same volume, sizes
  preserved. The Trash row itself is still deleted for real — it cannot be
  moved into itself.
- `purge undo`: moves the newest `--trash` run back to where it came from.
  Refuses to overwrite anything that exists again, to restore outside your
  home directory, or to move anything that is not inside the Trash. The
  manifest is marked `undoneAt`, `history` shows `undone`, and the lifetime
  total leaves it out. Plain runs still delete for real and cannot be undone;
  `undo` says so.
- Electron app caches: any folder under `~/Library/Application Support`
  with both `Cache` and `Code Cache` — Slack, Discord, Notion, Figma,
  Postman, Teams, Zoom, and apps purge has never heard of — has its
  `Cache`, `Code Cache`, `GPUCache` and Dawn shader caches offered in the
  `caches` group. `Local Storage`, `IndexedDB`, `Session Storage` and
  `Service Worker` are never touched. Apps other scanners own are skipped.
- `pkg` group: Go module download cache, Maven repository, CocoaPods specs,
  pub cache, NuGet packages, Composer cache, Yarn Berry cache, and the conda
  package cache under miniconda3/anaconda3/miniforge3/mambaforge/.conda.
- `builds` group: `.terraform`, `.dart_tool`, `.gradle`, `.tox`,
  `.mypy_cache`, `.pytest_cache`, `.ruff_cache`, `.angular`, `.docusaurus`,
  `.serverless`; `build/` beside a `pubspec.yaml`, Gradle or CMake manifest;
  `target/` beside `pom.xml` or `build.sbt`; a project `.cache/` beside a
  `package.json`.
- `xcode` group: SwiftUI preview simulators (`Xcode/UserData/Previews`).
- `heavy` group: simulator devices, Android emulators and system images,
  Ollama and LM Studio models, OrbStack data — each dangerous-by-default
  with a warning naming exactly what the loss is and which native tool
  reclaims the space more gently.
- The summary asks for a GitHub star on your first three runs, then never
  again. Terminal only, never in `--json`, no network involved — the count
  comes from the manifests purge already writes.

### Changed
- A path the reaper could not remove (permission denied, a file held open)
  is now listed by name with its error code under `could not delete`,
  instead of being counted among items that "changed since the scan".
- Ctrl+C during deletion stops at the next item boundary, writes the
  manifest for everything already removed, prints the partial summary and
  exits 130. Before, it killed the process with no record.
- A run record that cannot be saved (unwritable `~/.purge`) no longer
  hides the summary of what was just deleted; it prints a warning instead.
- Review screen rows are fitted to the terminal width: long paths are
  middle-ellipsized with their tail kept, the note gives way before the
  warning, and nothing wraps and garbles the frame on an 80-column
  terminal.
- A one-line notice on stderr when running under a Node older than 22.18,
  naming both versions. Advisory only; the run continues.
- The walker no longer enters `~/.npm`, `~/.bun`, `~/.gradle`, `~/.m2`,
  `~/go/pkg/mod`, conda distributions or the heavy roots — they are offered
  whole by their own scanners, and walking the npm cache alone cost seconds.
- The release workflow now creates a GitHub Release with the changelog
  section as its notes, and bumps the Homebrew tap formula when a
  `TAP_GITHUB_TOKEN` secret is present.

## [0.7.1] - 2026-09-08

### Changed
- README: added a troubleshooting note for `npm i purge-cli` failing with
  `404 … gigabye-0.1.0.tgz`. purge shipped for a few hours on Aug 30 under
  its old name, `gigabye`, since unpublished; the error means the current
  directory's `package.json` still lists it. The note explains the fix and
  points at `npm i -g` / `npx purge-cli@latest`, which never read the
  current directory's dependencies. No code changes.

## [0.7.0] - 2026-08-30

### Changed
- The `orphans` and `heavy` groups are deletable — by explicit, per-row
  opt-in. Until now they were report-only: purge showed you 70 GB of
  Docker.raw and refused to help. Each row now arrives unchecked with a
  warning naming exactly what the loss is ("a device backup — deleting it
  is permanent", "destroys all Docker containers, images & volumes — quit
  Docker Desktop first"), and can be checked in the review screen. The
  friction is kept where it matters: select-all and the group checkbox pass
  over these rows, they are never pre-checked, `--yes` never deletes one,
  and the reaper still refuses any row whose warning the user was not shown.
- `--json` output gains a `dangerous` field per item.

## [0.6.1] - 2026-08-30

### Fixed
- `--version` (and the banner) reported a stale hardcoded version; it now
  reads from `package.json`, so it can never drift again.
- Added a `purge-cli` bin alias. On Macs where the npm bin directory sits
  after `/usr/sbin` in `PATH`, typing `purge` ran macOS's own disk-buffer
  purge tool ("Unable to purge disk buffers: Operation not permitted");
  `purge-cli` always resolves to this tool.

## [0.6.0] - 2026-08-30

### Added
- Cache discovery: the `caches` group now finds `cache`/`tmp`/`logs`
  directories inside any hidden `~/.tool` folder by naming convention —
  tools purge has never heard of get their junk found automatically.
  Identity dirs (`.ssh`, `.gnupg`, `.aws`, ...) are never probed, dot dirs
  other scanners own are left to their groups, and anything already
  claimed this scan is never duplicated. Junk names match
  case-insensitively so case-sensitive APFS behaves like the default.
- `pkg` group: the npx cache (`~/.npm/_npx`) and the pnpm store
  (`~/Library/pnpm/store`, covering every store version).

## [0.5.0] - 2026-08-30

### Added
- `tab` / `shift+tab` hop checkbox-to-checkbox on the review screen,
  skipping group headers and wrapping at the ends — the fastest way to
  reach one particular box.

## [0.4.0] - 2026-08-30

### Added
- The cyan/blue/gray palette: 256-color headers, sizes and chrome, a
  deep-blue cursor bar instead of reverse video, a cyan→blue gradient
  reap bar, and a shimmer sweep across the PURGE wordmark on the review
  screen. Plain-text output is byte-identical when color is off, and the
  test suite enforces it.

## [0.3.0] - 2026-08-30

### Added
- `agents` group: caches, logs and scratch data of every coding agent found
  on the machine — Claude Desktop/Code, Codex, Cursor, Gemini CLI, Copilot
  CLI, opencode, aider. Session history (Claude transcripts, Codex sessions)
  is always downgraded: visible, unchecked, warned.
- Interactive review screen upgrades: focusable group headers (space toggles
  the whole group), fold/unfold groups (`←`/`→`), live path filter (`/`),
  jump keys (`g`/`G`), item counts on headers, selected-count footer.

### Changed
- The `claude` group is now the `agents` group. The old name keeps working
  everywhere (`purge claude`, `~/.purgerc` groups) as an alias.

### Fixed
- A `~/.purgerc` groups list containing only unrecognized names now narrows
  the scan to nothing instead of silently widening it to every group.
- Confirming with an active filter that hides checked rows now reveals them
  first; nothing can be deleted sight-unseen from a filtered view.
- Escape no longer quits the review screen (it only clears the filter), so
  a reflex keypress cannot discard minutes of checkbox work.
- Codex sqlite log databases are only offered when idle (no `-wal`/`-shm`
  sidecars), preventing torn deletion of a live database.
- Gemini CLI checkpoints (`~/.gemini/tmp`) are downgraded like all other
  agent session state.
- Group headers show an aggregate checkbox (`[x]`/`[~]`/`[ ]`), so toggling
  a folded group has visible feedback.

## [0.2.0] - 2026-08-30

### Added
- Deep-scan groups: `caches` (every folder in `~/Library/Caches` and
  `~/.cache`), `logs` (`~/Library/Logs`), `claude` (Claude Desktop/Code
  caches, transcripts, sandbox scratchpads), `heavy` (iOS backups, Trash,
  `Docker.raw` — report-only).
- Guard downgrades for iCloud-backed caches, ML model caches, and Claude
  session history; exact-match home-guard allowlist for the Claude scratchpad.
- Live progress: braille spinner with running size counter during scan,
  byte-accurate progress bar during deletion, block-letter wordmark.

### Changed
- **Renamed from `gigabye` to `purge`** (npm package `purge-cli`, binary
  `purge`, config `~/.purgerc`, manifests `~/.purge/runs/`).

## [0.1.0] - 2026-08-29

Initial release as `gigabye`: builds/pkg/xcode/browsers/editors/orphans
groups, guard pipeline, review TUI, manifests and history.
