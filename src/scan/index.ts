import path from 'node:path'
import type { Candidate, Group } from '../types.ts'
import { walk } from './walker.ts'
import { diskUsage } from '../util/du.ts'
import type { PathScanner, RawCandidate, ScanContext, WalkScanner } from './scanner.ts'
import { buildsScanner } from './builds.ts'
import { nodeModulesScanner } from './node-modules.ts'
import { cargoScanner } from './cargo.ts'
import { pythonScanner } from './python.ts'
import { pkgCacheScanner } from './pkg-cache.ts'
import { xcodeScanner } from './xcode.ts'
import { editorsScanner } from './editors.ts'
import { browsersScanner } from './browsers.ts'
import { orphansScanner } from './orphans.ts'
import { sysCachesScanner } from './sys-caches.ts'
import { discoverScanner } from './discover.ts'
import { logsScanner } from './logs.ts'
import { agentsScanner } from './agents.ts'
import { heavyScanner } from './heavy.ts'
import { electronScanner } from './electron.ts'
import { findUnclaimed } from './unclaimed.ts'

const WALK_SCANNERS: WalkScanner[] = [
  buildsScanner, nodeModulesScanner, cargoScanner, pythonScanner,
]

const PATH_SCANNERS: PathScanner[] = [
  pkgCacheScanner, xcodeScanner, editorsScanner, browsersScanner, orphansScanner,
  sysCachesScanner, logsScanner, agentsScanner, heavyScanner,
  // after orphans on purpose: an app offered whole is not also offered in pieces
  electronScanner,
  // last on purpose: discovery dedupes against everything claimed above
  discoverScanner,
]

/**
 * Appended to the scanner's note on a row purge could not measure. "your
 * terminal", not "Terminal": the app that needs access is whichever one the
 * user runs purge in (iTerm, Ghostty, ...).
 */
export const SIZE_UNKNOWN_NOTE = 'size unknown — grant your terminal Full Disk Access'

/** Sizing is I/O bound. Bound the concurrency so a big home directory does not thrash. */
const SIZING_CONCURRENCY = 8

/**
 * Home-relative directories the walk never enters. diskdiet excluded these
 * with `-not -path`, and dropping them was a real regression: `~/Library`
 * alone contains thousands of `dist`, `build` and `node_modules` directories
 * belonging to installed applications, and walking it is slow.
 *
 * The fixed-path scanners still reach into ~/Library deliberately; they do
 * not use the walker.
 */
const SKIP_UNDER_HOME = [
  'Library', 'Applications', 'Pictures', 'Music', 'Movies',
  '.vscode', '.cursor', '.claude', '.codex', '.windsurf', '.local', '.rustup', '.cargo/registry',
  // owned by the caches scanner; the walker would claim venvs buried inside it
  '.cache',
  // package caches the pkg scanner offers whole. Walking them is slow (the
  // npm cache alone is tens of thousands of directories) and every `dist/`
  // or `node_modules` inside is part of a download, not a project.
  '.npm', '.bun', '.gradle', '.m2', '.pub-cache', '.nuget', '.composer', '.cocoapods', '.yarn',
  'go/pkg/mod', 'miniconda3', 'anaconda3', 'miniforge3', 'mambaforge', '.conda',
  // heavy items the heavy scanner offers whole
  '.android', '.ollama', '.lmstudio', '.orbstack',
  // version managers and cargo's git checkouts: every `build/` or `dist/`
  // in there belongs to an installed runtime or a dependency, not a project
  '.nvm', '.pyenv', '.rbenv', '.asdf', '.cargo/git', '.net',
]

async function sizeAll(
  raw: RawCandidate[],
  onProgress?: (done: number, bytes: number) => void,
): Promise<Candidate[]> {
  const out: Candidate[] = []
  let cursor = 0
  let done = 0
  let total = 0

  async function worker() {
    for (;;) {
      const i = cursor++
      const item = raw[i]
      if (item === undefined) return
      const { bytes, unreadable } = await diskUsage(item.path)
      if (unreadable) {
        // Appended, never replacing: "Slack.app not installed" still matters.
        const note = item.note ? `${item.note} · ${SIZE_UNKNOWN_NOTE}` : SIZE_UNKNOWN_NOTE
        out.push({ ...item, bytes, sizeUnknown: true, note })
      } else {
        out.push({ ...item, bytes })
      }
      total += bytes
      onProgress?.(++done, total)
    }
  }

  await Promise.all(Array.from({ length: SIZING_CONCURRENCY }, worker))
  return out
}

/**
 * One filesystem walk plus the fixed-path probes, then a bounded-concurrency
 * sizing pass. Claimed directories are pruned, so a `dist/` nested inside an
 * already-claimed `.next/` is never counted twice.
 */
/**
 * What the scan is doing right now, for the live status line: walking
 * project folders, probing the known paths, sizing `total` candidates, then
 * measuring what no scanner claimed.
 */
export type ScanStage = { name: 'walk' | 'probe' | 'size' | 'rest'; total?: number }

export async function scan(
  ctx: ScanContext,
  opts: {
    groups: Group[]
    minSizeBytes: number
    onProgress?: (done: number, bytes: number) => void
    onHidden?: (count: number, bytes: number) => void
    onStage?: (stage: ScanStage) => void
  },
): Promise<Candidate[]> {
  const wanted = new Set(opts.groups)
  const raw: RawCandidate[] = []
  // "Unclaimed" means claimed by no scanner at all, not by none of the
  // groups asked for: `purge unclaimed` alone must not list the npm cache.
  // So every fixed-path scanner runs, and the group filter is applied to
  // the result instead.
  const wantRest = wanted.has('unclaimed')

  const activeWalkers = WALK_SCANNERS.filter((s) => wanted.has(s.group))
  if (activeWalkers.length > 0) {
    opts.onStage?.({ name: 'walk' })
    const skipRoots = new Set(SKIP_UNDER_HOME.map((rel) => path.join(ctx.home, rel)))
    await walk(
      ctx.home,
      async (v) => {
        for (const scanner of activeWalkers) {
          const hit = await scanner.inspect(v, ctx)
          if (hit === null) continue
          raw.push(hit)
          return { prune: true } // never look inside something already claimed
        }
        return { prune: false }
      },
      { skip: (abs) => skipRoots.has(abs) },
    )
  }

  opts.onStage?.({ name: 'probe' })
  for (const scanner of PATH_SCANNERS) {
    if (!wanted.has(scanner.group) && !wantRest) continue
    raw.push(...(await scanner.probe(ctx, new Set(raw.map((r) => r.path)))))
  }

  opts.onStage?.({ name: 'size', total: raw.length })
  const all = await sizeAll(raw, opts.onProgress)
  if (wantRest) {
    opts.onStage?.({ name: 'rest' })
    all.push(...(await findUnclaimed(ctx, all, ctx.unclaimedFloorBytes)))
  }
  const sized = all.filter((c) => wanted.has(c.group))
  // An unmeasurable row is never "small": hiding it would hide the biggest
  // unknowns, so it passes the floor and sorts after the sized rows.
  const hidden = sized.filter((c) => !c.sizeUnknown && c.bytes < opts.minSizeBytes)
  opts.onHidden?.(hidden.length, hidden.reduce((sum, c) => sum + c.bytes, 0))
  return sized
    .filter((c) => c.sizeUnknown || c.bytes >= opts.minSizeBytes)
    .sort((a, b) => Number(a.sizeUnknown === true) - Number(b.sizeUnknown === true) || b.bytes - a.bytes)
}
