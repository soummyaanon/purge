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
 */
export async function diskUsage(target: string): Promise<{ bytes: number; unreadable: boolean }> {
  return await measure(target, true)
}

async function measure(target: string, isRoot: boolean): Promise<{ bytes: number; unreadable: boolean }> {
  let st
  try {
    st = await fs.lstat(target)
  } catch {
    return { bytes: 0, unreadable: false }
  }

  if (st.isSymbolicLink()) return { bytes: st.blocks * 512, unreadable: false }
  if (!st.isDirectory()) return { bytes: st.blocks * 512, unreadable: false }

  let total = st.blocks * 512
  let entries
  try {
    entries = await fs.readdir(target, { withFileTypes: true })
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return { bytes: total, unreadable: isRoot && (code === 'EPERM' || code === 'EACCES') }
  }

  for (const entry of entries) {
    total += (await measure(path.join(target, entry.name), false)).bytes
  }
  return { bytes: total, unreadable: false }
}
