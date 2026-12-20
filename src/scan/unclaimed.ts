import path from 'node:path'
import type { Candidate } from '../types.ts'
import { diskUsage } from '../util/du.ts'
import { formatBytes } from '../util/bytes.ts'
import type { ScanContext } from './scanner.ts'
import { subdirNames } from './enumerate.ts'

/**
 * What the curated scanners leave behind. Every scanner above knows a list
 * of names; a tool released last month is on none of them, and its 3 GB in
 * ~/.newtool stays invisible until someone adds a line of code. This pass
 * measures the places tools keep their data and reports any folder where a
 * lot of space is still unaccounted for.
 *
 * The rows are information only. purge does not know what is in them — they
 * may be an app's whole library — so the unclaimed guard makes every one
 * report-only: shown, sized, never checkable, never deleted.
 */

/** Below this much unaccounted space a folder is not worth a row. */
export const UNCLAIMED_FLOOR = 100 * 1024 * 1024

/** Home-relative parents whose children are each one app's or tool's data. */
const PARENTS = ['Library/Application Support', 'Library/Containers', 'Library/Group Containers']

/**
 * Dot directories that are never measured: the Trash has its own heavy row,
 * and the rest hold keys and credentials — purge does not look inside those
 * for any reason, the same rule the discovery scanner follows.
 */
const SKIP_DOT_DIRS: ReadonlySet<string> = new Set([
  '.Trash', '.ssh', '.gnupg', '.aws', '.kube', '.docker', '.config',
])

const NOTE_FLOOR = 10 * 1024 * 1024

const CONCURRENCY = 4

export async function findUnclaimed(
  ctx: ScanContext, claimed: ReadonlyArray<Candidate>, floor = UNCLAIMED_FLOOR,
): Promise<Candidate[]> {
  const dirs: string[] = []
  for (const rel of PARENTS) {
    const parent = path.join(ctx.home, rel)
    for (const name of await subdirNames(parent)) dirs.push(path.join(parent, name))
  }
  for (const name of await subdirNames(ctx.home)) {
    if (name.startsWith('.') && !SKIP_DOT_DIRS.has(name)) dirs.push(path.join(ctx.home, name))
  }

  // Claimed subtrees are skipped rather than measured and subtracted: they
  // were sized once already, and they are where most of the files are.
  const skip = new Set(claimed.map((c) => c.path))
  const out: Candidate[] = []
  let cursor = 0
  async function worker() {
    for (;;) {
      const dir = dirs[cursor++]
      if (dir === undefined) return
      // Offered whole by a scanner, or sitting inside something that is.
      if (claimed.some((c) => dir === c.path || dir.startsWith(c.path + path.sep))) continue

      const { bytes: rest, unreadable } = await diskUsage(dir, skip)
      if (unreadable || rest < floor) continue
      const listed = claimed.reduce((n, c) => (c.path.startsWith(dir + path.sep) ? n + c.bytes : n), 0)
      out.push({
        path: dir,
        label: dir.slice(ctx.home.length + 1),
        group: 'unclaimed',
        bytes: rest,
        // A few KB already listed elsewhere is not worth the words.
        ...(listed >= NOTE_FLOOR ? { note: `${formatBytes(listed)} more is listed above` } : {}),
      })
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  return out
}
