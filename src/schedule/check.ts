import type { Reviewed } from '../types.ts'
import { formatBytes } from '../util/bytes.ts'
import type { Runner } from './launchd.ts'

/** Shared by the install message and the check so the number a user is told is the number acted on. */
export const DEFAULT_NOTIFY_ABOVE_GB = 5

const GB = 1024 ** 3 // same base as formatBytes, so "5 GB" means what the report shows

export function notifyMessage(bytes: number): string {
  return `${formatBytes(bytes)} reclaimable — run purge`
}

/** Bytes a plain `purge` would pre-check, or null when below the threshold. */
export function shouldNotify(reviewed: Reviewed[], notifyAboveGB: number): number | null {
  const bytes = reviewed.reduce((n, r) => (r.selected && r.selectable ? n + r.bytes : n), 0)
  return bytes > 0 && bytes >= notifyAboveGB * GB ? bytes : null
}

/** The message is embedded in AppleScript source, so quote and backslash must be escaped. */
export async function notify(msg: string, run: Runner): Promise<void> {
  const safe = msg.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  await run('osascript', ['-e', `display notification "${safe}" with title "purge"`])
}
