import { ALLOW, type Guard } from './guard.ts'

/**
 * An unclaimed row is a folder no scanner recognises: purge measured it and
 * knows nothing else about it. It could be a cache or it could be the only
 * copy of someone's work, so it is report-only — visible so the space is
 * not a mystery, never checkable, and refused by the reaper.
 */
export const unclaimedGuard: Guard = {
  name: 'unclaimed',
  check(c) {
    return c.group === 'unclaimed'
      ? { action: 'report', warning: 'shown for its size only' }
      : ALLOW
  },
}
