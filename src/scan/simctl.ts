import path from 'node:path'
import { execFile } from 'node:child_process'
import { exists } from '../util/exists.ts'

export type SimDevice = {
  udid: string
  name: string
  runtime: string
  available: boolean
  /** simctl's `availabilityError`, verbatim, when it gave one. */
  unavailableReason?: string
}

/**
 * True only when simctl says the device's RUNTIME is gone — the one case a
 * simulator can never boot again. simctl also reports isAvailable:false when
 * just the device TYPE profile is missing (xcode-select points at an older
 * Xcode than the one that created it); that simulator still boots from the
 * other Xcode and holds real app data, so it is not junk.
 */
export function runtimeMissing(d: SimDevice): boolean {
  return !d.available && /runtime profile not found/i.test(d.unavailableReason ?? '')
}

/** `com.apple.CoreSimulator.SimRuntime.iOS-17-2` → `iOS 17.2`. */
function runtimeName(key: string): string {
  const last = key.split('.').at(-1) ?? key
  const i = last.indexOf('-')
  return i < 0 ? last : `${last.slice(0, i)} ${last.slice(i + 1).replaceAll('-', '.')}`
}

/**
 * Shape-check `simctl list devices -j` by hand (zero runtime deps). Null on
 * anything unexpected, so callers fall back to the single coarse row rather
 * than mislabel or hide a simulator.
 */
export function parseSimctlJson(stdout: string): SimDevice[] | null {
  let raw: unknown
  try { raw = JSON.parse(stdout) } catch { return null }
  const devices = (raw as { devices?: unknown } | null)?.devices
  if (typeof devices !== 'object' || devices === null || Array.isArray(devices)) return null
  const out: SimDevice[] = []
  for (const [key, list] of Object.entries(devices)) {
    if (!Array.isArray(list)) return null
    for (const d of list as unknown[]) {
      const r = d as { udid?: unknown; name?: unknown; isAvailable?: unknown; availabilityError?: unknown } | null
      if (typeof r?.udid !== 'string' || typeof r.name !== 'string' || typeof r.isAvailable !== 'boolean') return null
      out.push({
        udid: r.udid, name: r.name, runtime: runtimeName(key), available: r.isAvailable,
        ...(!r.isAvailable && typeof r.availabilityError === 'string' && r.availabilityError !== ''
          ? { unavailableReason: r.availabilityError } : {}),
      })
    }
  }
  return out
}

/**
 * Read-only. Checks for the Devices directory before spawning anything:
 * on a Mac without developer tools, running xcrun pops an install dialog.
 */
export async function listSimulators(home: string): Promise<SimDevice[] | null> {
  if (!(await exists(path.join(home, 'Library', 'Developer', 'CoreSimulator', 'Devices')))) return null
  return new Promise((resolve) => {
    // Timeout: a wedged simctl must not hang the whole scan.
    execFile(
      'xcrun', ['simctl', 'list', 'devices', '-j'],
      { timeout: 10_000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => resolve(err ? null : parseSimctlJson(stdout)),
    )
  })
}
