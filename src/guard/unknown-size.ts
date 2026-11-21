import { ALLOW, type Guard } from './guard.ts'

/**
 * A row purge could not size (macOS denied the read: Safari's and HomeKit's
 * caches, Chrome's on-device model without Full Disk Access) is a row purge
 * cannot see inside. It may be tiny or it may be the user's only copy of
 * something. Downgrade, not danger: it arrives unchecked and warned, but a
 * user who has granted access elsewhere or simply wants it gone can still
 * sweep it up with the group checkbox.
 *
 * Reads only the candidate's own sizeUnknown flag, which the reaper's re-run
 * carries over unchanged, so the verdict is stable across the review window.
 */
export const unknownSizeGuard: Guard = {
  name: 'unknown-size',
  check(c) {
    return c.sizeUnknown === true
      ? { action: 'downgrade', warning: 'size unknown — purge cannot see inside' }
      : ALLOW
  },
}
