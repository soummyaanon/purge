import type { Candidate, Reviewed } from '../types.ts'
import type { Guard, GuardContext } from './guard.ts'
import { homeGuard } from './home.ts'
import { symlinkGuard } from './symlink.ts'
import { volumeGuard } from './volume.ts'
import { syncRootsGuard } from './sync-roots.ts'
import { keepGuard } from './keep.ts'
import { dangerGuard } from './danger.ts'
import { fragileGuard } from './fragile.ts'
import { unknownSizeGuard } from './unknown-size.ts'
import { gitGuard, annotateGitStatus } from './git.ts'
import { unclaimedGuard } from './unclaimed.ts'

/** Cheap, path-only guards run first so the expensive ones see fewer candidates. */
const GUARDS: Guard[] = [
  homeGuard, keepGuard, unclaimedGuard, dangerGuard, syncRootsGuard, fragileGuard, unknownSizeGuard, symlinkGuard, volumeGuard, gitGuard,
]

/**
 * Runs every guard over every candidate.
 *
 * Precedence is block > report > downgrade > allow. A blocked candidate is
 * dropped from the result entirely, so it can never be rendered, never be
 * selected, and never reach the reaper. A report-only candidate is rendered
 * but arrives with selectable:false, which the TUI and the reaper both
 * honour. A downgraded candidate survives but arrives unchecked with its
 * warnings attached.
 */
export async function applyGuards(cands: Candidate[], ctx: GuardContext): Promise<Reviewed[]> {
  const gitIgnored = await annotateGitStatus(cands)
  const fullCtx: GuardContext = { ...ctx, gitIgnored }
  const out: Reviewed[] = []

  for (const c of cands) {
    let blocked = false
    let reportOnly = false
    let dangerous = false
    const warnings: string[] = []

    for (const guard of GUARDS) {
      const verdict = await guard.check(c, fullCtx)
      // block wins outright, and every guard still runs before it, so a
      // report-only or dangerous candidate outside home is dropped rather
      // than shown.
      if (verdict.action === 'block') { blocked = true; break }
      if (verdict.action === 'report') { reportOnly = true; warnings.push(verdict.warning); continue }
      if (verdict.action === 'danger') { dangerous = true; warnings.push(verdict.warning); continue }
      if (verdict.action === 'downgrade') warnings.push(verdict.warning)
    }

    if (blocked) continue
    out.push({
      ...c,
      selectable: !reportOnly,
      selected: !reportOnly && warnings.length === 0,
      ...(dangerous ? { dangerous: true } : {}),
      warnings,
    })
  }

  return out
}

export type { GuardContext } from './guard.ts'
