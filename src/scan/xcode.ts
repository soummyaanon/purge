import path from 'node:path'
import { exists } from '../util/exists.ts'
import type { PathScanner, RawCandidate, ScanContext } from './scanner.ts'
import { runtimeMissing, type SimDevice } from './simctl.ts'

/**
 * Xcode Archives are deliberately absent from this list. They are shipping
 * artifacts containing dSYMs needed to symbolicate crash reports from
 * already-released builds — losing one is unrecoverable.
 */
const TARGETS: Array<[string, string, string | undefined]> = [
  ['Library/Developer/Xcode/DerivedData', 'Xcode DerivedData', undefined],
  ['Library/Developer/Xcode/iOS DeviceSupport', 'iOS DeviceSupport', 'needs that exact device + iOS build to rebuild'],
  ['Library/Developer/Xcode/watchOS DeviceSupport', 'watchOS DeviceSupport', 'needs that exact device + OS build to rebuild'],
  ['Library/Developer/Xcode/tvOS DeviceSupport', 'tvOS DeviceSupport', 'needs that exact device + OS build to rebuild'],
  ['Library/Developer/Xcode/visionOS DeviceSupport', 'visionOS DeviceSupport', 'needs that exact device + OS build to rebuild'],
  ['Library/Developer/CoreSimulator/Caches', 'Simulator caches', undefined],
  ['Library/Developer/Xcode/DocumentationCache', 'Xcode documentation cache', undefined],
  // Simulator clones Xcode makes for parallel tests and for playgrounds.
  // Both are created again by the next test run or playground.
  ['Library/Developer/XCTestDevices', 'Xcode test simulators', undefined],
  ['Library/Developer/XCPGDevices', 'Xcode playground simulators', undefined],
  // The simulators SwiftUI previews boot. Rebuilt the next time a canvas opens.
  ['Library/Developer/Xcode/UserData/Previews', 'Xcode Previews', undefined],
]

export const xcodeScanner: PathScanner = {
  name: 'xcode',
  group: 'xcode',
  async probe(ctx) {
    const out: RawCandidate[] = []
    for (const [rel, label, note] of TARGETS) {
      const full = path.join(ctx.home, rel)
      if (await exists(full)) out.push({ path: full, label, group: 'xcode', ...(note ? { note } : {}) })
    }
    // Simulators whose runtime is gone can never boot again: plain junk.
    // Any other unavailable simulator goes to heavy (see runtimeMissing).
    for (const s of await simulatorDirs(ctx)) {
      if (runtimeMissing(s.device)) {
        out.push({ path: s.dir, label: `${s.device.name} (${s.device.runtime})`, group: 'xcode', note: 'runtime no longer installed' })
      }
    }
    return out
  },
}

/**
 * Simulators that have a directory on disk. A listed UDID with no directory
 * yields nothing; a directory simctl does not list is left to no row at all.
 */
export async function simulatorDirs(ctx: ScanContext): Promise<Array<{ device: SimDevice; dir: string }>> {
  const devices = await ctx.listSimulators?.()
  if (!devices) return []
  const out: Array<{ device: SimDevice; dir: string }> = []
  for (const device of devices) {
    const dir = path.join(ctx.home, 'Library', 'Developer', 'CoreSimulator', 'Devices', device.udid)
    if (await exists(dir)) out.push({ device, dir })
  }
  return out
}
