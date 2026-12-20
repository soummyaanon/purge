import fs from 'node:fs/promises'
import path from 'node:path'
import { exists } from '../util/exists.ts'
import type { PathScanner, RawCandidate } from './scanner.ts'
import { subdirNames } from './enumerate.ts'
import { simulatorDirs } from './xcode.ts'
import { runtimeMissing } from './simctl.ts'

/**
 * Things that are huge but NOT junk: device backups, the Trash, container VM
 * disks, every simulator and emulator, local LLM weights. The danger guard
 * marks every row here dangerous — shown unchecked with a warning naming the
 * loss, deletable only by checking the row itself. The note says which
 * native tool reclaims the space gently.
 */

/** Fixed home-relative probes: path → label → note. */
const FIXED: Array<[string, string, string]> = [
  ['Library/Developer/CoreSimulator/Devices', 'Simulator devices', 'xcrun simctl delete unavailable is gentler'],
  ['.android/avd', 'Android emulators', 'delete via Android Studio → Device Manager'],
  ['Library/Android/sdk/system-images', 'Android system images', 'remove via SDK Manager'],
  ['.ollama/models', 'Ollama models', 'ollama rm <model> is gentler'],
  ['.lmstudio/models', 'LM Studio models', 'delete via LM Studio → My Models'],
  ['.cache/lm-studio/models', 'LM Studio models', 'delete via LM Studio → My Models'],
  ['.orbstack/data', 'OrbStack data', 'orb prune is gentler'],
]
/**
 * Language runtimes installed by a version manager, one row each: home-
 * relative parent → label prefix → the gentler way.
 */
const TOOLCHAINS: Array<[string, string, string]> = [
  ['.rustup/toolchains', 'Toolchain Rust', 'rustup toolchain uninstall is gentler'],
  ['.local/share/uv/python', 'Toolchain uv Python', 'uv python uninstall is gentler'],
  ['.pyenv/versions', 'Toolchain pyenv Python', 'pyenv uninstall is gentler'],
  ['.nvm/versions/node', 'Toolchain nvm Node', 'nvm uninstall is gentler'],
]

/** Disk images and installer packages: used once, then forgotten in Downloads. */
const INSTALLER_EXT = new Set(['.dmg', '.pkg', '.iso', '.xip'])

async function installers(home: string): Promise<RawCandidate[]> {
  const dir = path.join(home, 'Downloads')
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    return entries
      .filter((e) => e.isFile() && INSTALLER_EXT.has(path.extname(e.name).toLowerCase()))
      .map((e) => ({
        path: path.join(dir, e.name), label: `Installer ${e.name}`, group: 'heavy' as const,
        note: 'no longer needed once the app is installed',
      }))
  } catch {
    return [] // no Downloads, or macOS denied the read
  }
}

export const heavyScanner: PathScanner = {
  name: 'heavy',
  group: 'heavy',
  async probe(ctx) {
    const out: RawCandidate[] = []

    const backups = path.join(ctx.home, 'Library', 'Application Support', 'MobileSync', 'Backup')
    for (const name of await subdirNames(backups)) {
      out.push({
        path: path.join(backups, name),
        label: `iOS backup ${name}`,
        group: 'heavy',
        note: 'delete via Finder → manage backups',
      })
    }

    const trash = path.join(ctx.home, '.Trash')
    if (await exists(trash)) {
      out.push({ path: trash, label: '.Trash', group: 'heavy', note: 'empty via Finder' })
    }

    const dockerRaw = path.join(
      ctx.home, 'Library', 'Containers', 'com.docker.docker', 'Data', 'vms', '0', 'data', 'Docker.raw',
    )
    if (await exists(dockerRaw)) {
      out.push({
        path: dockerRaw,
        label: 'Docker.raw',
        group: 'heavy',
        note: 'shrink via Docker Desktop → disk size',
      })
    }

    // One row per simulator that could still boot — available, or unavailable
    // for any reason other than a missing runtime (those are xcode junk). The
    // coarse row only when we cannot list them.
    const devices = await ctx.listSimulators?.()
    if (devices) {
      for (const s of await simulatorDirs(ctx)) {
        if (runtimeMissing(s.device)) continue
        const note = s.device.available
          ? 'xcrun simctl delete is gentler'
          : s.device.unavailableReason !== undefined
            ? `unavailable: ${s.device.unavailableReason}`
            : 'unavailable (simctl gave no reason)'
        out.push({
          path: s.dir,
          label: `Simulator ${s.device.name} (${s.device.runtime})`,
          group: 'heavy',
          note,
        })
      }
      // Before per-simulator rows existed, this space was in the coarse
      // row. A directory simctl does not list (another Xcode's device set, a
      // half-deleted device) must not vanish from view just because a list
      // now exists. Directories only: device_set.plist is not a device.
      const devicesDir = path.join(ctx.home, 'Library', 'Developer', 'CoreSimulator', 'Devices')
      const listed = new Set(devices.map((d) => d.udid))
      for (const name of await subdirNames(devicesDir)) {
        if (listed.has(name)) continue
        out.push({
          path: path.join(devicesDir, name),
          label: `Simulator ${name} (not listed by simctl)`,
          group: 'heavy',
          note: 'simctl does not know this device',
        })
      }
    }

    for (const [rel, label, note] of FIXED) {
      if (devices && label === 'Simulator devices') continue
      const full = path.join(ctx.home, rel)
      if (await exists(full)) out.push({ path: full, label, group: 'heavy', note })
    }

    for (const [rel, prefix, note] of TOOLCHAINS) {
      const root = path.join(ctx.home, rel)
      for (const name of await subdirNames(root)) {
        out.push({ path: path.join(root, name), label: `${prefix} ${name}`, group: 'heavy', note })
      }
    }

    out.push(...(await installers(ctx.home)))

    return out
  },
}
