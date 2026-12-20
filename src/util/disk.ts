import fs from 'node:fs/promises'

/**
 * Bytes a normal user can still write on the volume holding `p`, or null
 * when it cannot be read. This is the figure Finder calls "available" minus
 * purgeable space, so it moves by exactly what a delete frees.
 */
export async function freeBytes(p: string): Promise<number | null> {
  try {
    const s = await fs.statfs(p)
    return s.bavail * s.bsize
  } catch {
    return null
  }
}
