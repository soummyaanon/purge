import type { Group, Reviewed, RunManifest } from '../types.ts'
import { formatBytes, sizeCell } from '../util/bytes.ts'

export const HEADERS: Record<Group, string> = {
  builds: 'BUILD ARTIFACTS',
  pkg: 'PACKAGE CACHES',
  xcode: 'XCODE',
  caches: 'APP CACHES',
  browsers: 'BROWSER CACHES',
  editors: 'EDITOR CACHES',
  agents: 'CODING AGENTS',
  logs: 'LOGS',
  orphans: 'ORPHANED APP DATA',
  heavy: 'HEAVY ITEMS',
  unclaimed: 'NOT KNOWN TO PURGE',
}

export const ORDER: Group[] = [
  'builds', 'pkg', 'xcode', 'caches', 'browsers', 'editors', 'agents', 'logs', 'orphans', 'heavy', 'unclaimed',
]

type Paint = (s: string) => string
const plain: Paint = (s) => s

function palette(color: boolean) {
  if (!color) return { bold: plain, dim: plain, cyan: plain, yellow: plain, green: plain }
  const wrap = (code: string): Paint => (s) => `\x1b[${code}m${s}\x1b[0m`
  return { bold: wrap('1'), dim: wrap('2'), cyan: wrap('36'), yellow: wrap('33'), green: wrap('32') }
}

/** Replaces the home prefix with ~ so output is readable and screenshot-safe. */
export function tildify(p: string, home: string): string {
  return p.startsWith(home) ? `~${p.slice(home.length)}` : p
}

const BAR_WIDTH = 20

/**
 * One bar per group, all on the scale of the largest: `█` for what is
 * pre-checked, `▒` for what is found but left for the user to opt in to.
 * Any group with bytes gets at least one cell, so a small one never reads
 * as empty.
 */
export function shareBar(checked: number, found: number, max: number, width = BAR_WIDTH): { on: string; opt: string; off: string } {
  if (max <= 0 || found <= 0) return { on: '', opt: '', off: '░'.repeat(width) }
  const filled = Math.max(1, Math.round((found / max) * width))
  const on = Math.min(filled, Math.round((checked / max) * width))
  return { on: '█'.repeat(on), opt: '▒'.repeat(filled - on), off: '░'.repeat(width - filled) }
}

export function renderReport(items: Reviewed[], opts: {
  color: boolean
  home: string
  hidden?: { count: number; bytes: number; minSizeBytes: number }
  /** Free bytes on the home volume right now; adds the before/after line. */
  diskFree?: number
}): string {
  const c = palette(opts.color)
  const lines: string[] = []

  for (const group of ORDER) {
    const inGroup = items.filter((i) => i.group === group)
    if (inGroup.length === 0) continue

    const total = inGroup.reduce((n, i) => n + i.bytes, 0)
    lines.push('', `${c.bold(HEADERS[group])}  ${c.dim(`${formatBytes(total)} · ${inGroup.length} ${inGroup.length === 1 ? 'item' : 'items'}`)}`)

    for (const i of inGroup) {
      // '[-]' marks a row that exists for information only and cannot be checked.
      const box = !i.selectable ? '[-]' : i.selected ? '[x]' : '[ ]'
      // A guard warning that repeats the scanner note verbatim (Service
      // Worker says the same thing in both) would otherwise print twice.
      const note = i.note && !i.warnings.includes(i.note) ? c.dim(`  ${i.note}`) : ''
      const warn = i.warnings.length > 0 ? c.yellow(`  ! ${i.warnings.join(', ')}`) : ''
      lines.push(`  ${box} ${sizeCell(i).padStart(9)}  ${c.cyan(tildify(i.path, opts.home))}${note}${warn}`)
    }
  }

  const selected = items.filter((i) => i.selected && i.selectable).reduce((n, i) => n + i.bytes, 0)
  if (opts.hidden?.count) lines.push('', c.dim(`${opts.hidden.count} items under ${formatBytes(opts.hidden.minSizeBytes)} hidden (${formatBytes(opts.hidden.bytes)}) · --min-size 0 shows them`))

  // A long report scrolls its own headers away; the summary is the part
  // still on screen when it ends. Pointless for a single group.
  const groups = ORDER
    .map((group) => {
      const inGroup = items.filter((i) => i.group === group)
      return {
        group,
        count: inGroup.length,
        found: inGroup.reduce((n, i) => n + i.bytes, 0),
        checked: inGroup.filter((i) => i.selected && i.selectable).reduce((n, i) => n + i.bytes, 0),
      }
    })
    // Unclaimed folders are not junk purge found, so they get no bar: a bar
    // would put them on the same scale as what can actually be reclaimed.
    .filter((g) => g.count > 0 && g.group !== 'unclaimed')
  if (groups.length > 1) {
    const max = Math.max(...groups.map((g) => g.found))
    const nameWidth = Math.max(...groups.map((g) => HEADERS[g.group].length))
    lines.push('', c.bold('SUMMARY'))
    for (const g of groups) {
      const bar = shareBar(g.checked, g.found, max)
      lines.push(
        `  ${HEADERS[g.group].padEnd(nameWidth)}  ${c.cyan(bar.on)}${c.yellow(bar.opt)}${c.dim(bar.off)}`
        + `  ${formatBytes(g.found).padStart(9)}  ${c.dim(`${g.count} ${g.count === 1 ? 'item' : 'items'}`)}`,
      )
    }
    lines.push(c.dim(`  █ pre-checked   ▒ found, left unchecked for you to decide`))
  }

  // "Found" is what the user could reclaim by checking boxes; report-only
  // rows are not part of that.
  const found = items.filter((i) => i.selectable).reduce((n, i) => n + i.bytes, 0)
  lines.push('', c.bold(`reclaimable: ${formatBytes(selected)}`) + (found > selected ? c.dim(`  pre-checked, of ${formatBytes(found)} found`) : ''))
  if (opts.diskFree !== undefined) {
    lines.push(c.dim(`disk: ${formatBytes(opts.diskFree)} free now → ${formatBytes(opts.diskFree + selected)} after`))
  }
  return lines.join('\n')
}

export function renderJson(items: Reviewed[]): string {
  return JSON.stringify(
    {
      reclaimableBytes: items
        .filter((i) => i.selected && i.selectable)
        .reduce((n, i) => n + i.bytes, 0),
      items: items.map((i) => ({
        path: i.path, bytes: i.bytes, sizeUnknown: i.sizeUnknown === true, group: i.group,
        selected: i.selected, selectable: i.selectable,
        dangerous: i.dangerous === true, warnings: i.warnings,
      })),
    },
    null, 2,
  )
}

export const REPO_URL = 'github.com/soummyaanon/purge'

/**
 * `runCount` is how many manifests exist after this run. The star line shows
 * on a user's first three runs and then never again — one ask, at the one
 * moment the tool has visibly earned it, and no state beyond the manifests
 * purge already writes.
 */
export function renderSummary(
  m: RunManifest,
  opts: {
    color: boolean
    home?: string
    runCount?: number
    /** Free bytes on the home volume before and after the run. */
    disk?: { before: number; after: number }
  },
): string {
  const c = palette(opts.color)
  const home = opts.home ?? ''
  const trash = m.mode === 'trash'
  const lines = [
    '',
    c.green(c.bold(`${trash ? 'moved to Trash' : 'reclaimed'}: ${formatBytes(m.freedBytes)}`)),
  ]
  if (trash) lines.push(c.dim('empty the Trash to free the space · `purge undo` puts everything back.'))
  // Trashed items still occupy the disk, so the figure would not have moved.
  else if (opts.disk !== undefined) lines.push(c.dim(`disk free: ${formatBytes(opts.disk.before)} → ${formatBytes(opts.disk.after)}`))
  lines.push(c.dim('restart any browser or editor that was running.'))

  const failed = m.failed ?? []
  if (failed.length > 0) {
    lines.push('', c.yellow(`could not delete ${failed.length} item(s):`))
    for (const f of failed) {
      lines.push(`  ${formatBytes(f.bytes).padStart(9)}  ${c.cyan(tildify(f.path, home))}  ${c.dim(f.reason)}`)
    }
  }

  if (opts.runCount !== undefined && opts.runCount <= 3 && m.freedBytes > 0) {
    lines.push('', c.dim(`if purge helped, a ★ on ${REPO_URL} helps others find it.`))
  }
  return lines.join('\n')
}
