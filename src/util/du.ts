import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * On-disk bytes for a file or directory tree.
 *
 * Uses stat.blocks * 512 (allocated blocks), never stat.size. macOS
 * "Optimize Storage" leaves dataless iCloud placeholders whose logical
 * size is large and whose allocated size is zero; measuring by size
 * would make purge report freeing space that was never on disk.
 *
 * Never follows symlinks. Unreadable entries contribute 0.
 */
export async function diskUsageBytes(target: string): Promise<number> {
  return (await diskUsage(target)).bytes
}

/**
 * Like diskUsageBytes, but also says whether the root itself could not be
 * read (EPERM/EACCES, e.g. a TCC-protected folder without Full Disk Access).
 * Its bytes are then a lie of 0, so callers show "unknown" instead. Only the
 * root counts: an unreadable subdirectory just under-counts a readable tree.
 *
 * Absolute paths in `skip` are left out, subtree and all, without being
 * read: what remains of a folder once the parts already counted elsewhere
 * are set aside.
 */
export async function diskUsage(
  target: string, skip?: ReadonlySet<string>,
): Promise<{ bytes: number; unreadable: boolean }> {
  return await measure(target, true, skip)
}

/**
 * Process-wide cap on in-flight lstat/readdir calls. Sizing fans out across
 * every entry of every directory, and scan runs several sizing workers at
 * once; without a cap a wide tree queues unbounded syscalls and readdir can
 * exhaust file descriptors. Also the number of lanes per directory.
 *
 * 32 timed fastest of 32/64/128 on a full scan: the 8 sizing workers already
 * overlap, so a higher cap only adds kernel contention on filesystem
 * metadata, and peak memory grows with it.
 */
const MAX_INFLIGHT_STAT = 32

let inflight = 0
// Callers waiting for a permit, served newest first. LIFO keeps the walk
// depth-first, so pending work stays about depth x lanes; FIFO went
// breadth-first and queued most of a large tree at once.
const waiting: Array<() => void> = []

/**
 * Runs one syscall under a permit. The permit covers only the syscall, never
 * the recursion that follows: a parent holding a permit while awaiting its
 * children would let a deep tree park every permit and deadlock.
 */
async function limited<T>(op: () => Promise<T>): Promise<T> {
  if (inflight < MAX_INFLIGHT_STAT) inflight++
  else await new Promise<void>((resolve) => waiting.push(resolve))
  try {
    return await op()
  } finally {
    const next = waiting.pop()
    if (next) {
      // Hand the permit straight to the waiter; inflight is unchanged.
      next()
    } else {
      inflight--
    }
  }
}

async function measure(
  target: string, isRoot: boolean, skip?: ReadonlySet<string>,
): Promise<{ bytes: number; unreadable: boolean }> {
  if (!isRoot && skip?.has(target) === true) return { bytes: 0, unreadable: false }
  let st
  try {
    st = await limited(() => fs.lstat(target))
  } catch {
    return { bytes: 0, unreadable: false }
  }

  // lstat never reports a symlink as a directory, so a link counts as its
  // own blocks and is never followed.
  const own = st.blocks * 512
  if (!st.isDirectory()) return { bytes: own, unreadable: false }

  let names: string[]
  try {
    names = await limited(() => fs.readdir(target))
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return { bytes: own, unreadable: isRoot && (code === 'EPERM' || code === 'EACCES') }
  }

  // A fixed number of lanes per directory rather than one task per entry: a
  // cache directory with tens of thousands of entries would otherwise park
  // that many pending calls in memory at once.
  let total = own
  let next = 0
  async function lane() {
    for (let i = next++; i < names.length; i = next++) {
      const child = await measure(path.join(target, names[i] as string), false, skip)
      total += child.bytes
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAX_INFLIGHT_STAT, names.length) }, lane))
  return { bytes: total, unreadable: false }
}
