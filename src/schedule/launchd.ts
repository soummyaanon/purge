import fs from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'

export const LABEL = 'dev.bixai.purge'

export type Every = 'weekly' | 'monthly'

export type Runner = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>

/** execFile, never a shell: arguments are not re-parsed. The timeout keeps a wedged launchctl from hanging purge. */
export const realRunner: Runner = (cmd, args) =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: 10_000 }, (err, stdout, stderr) => {
      const code = err === null ? 0 : typeof err.code === 'number' ? err.code : 1
      resolve({ code, stdout: String(stdout), stderr: String(stderr) })
    })
  })

export function plistPath(home: string): string {
  return path.join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`)
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

export function buildPlist(o: { node: string; script: string; every: Every }): string {
  const when = o.every === 'weekly'
    ? '<key>Weekday</key><integer>1</integer>'
    : '<key>Day</key><integer>1</integer>'
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${esc(o.node)}</string>
    <string>${esc(o.script)}</string>
    <string>schedule</string>
    <string>check</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict>
    ${when}
    <key>Hour</key><integer>10</integer>
    <key>Minute</key><integer>0</integer>
  </dict>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>/dev/null</string>
</dict>
</plist>
`
}

/**
 * One-shot runners (npx, pnpm dlx, bunx) unpack into caches that get
 * garbage-collected — and purge's own `caches` group offers
 * ~/Library/Caches pre-checked, so the next ordinary purge would quietly
 * break a schedule pointing there.
 */
const EPHEMERAL = ['/_npx/', '/pnpm/dlx/', '/bunx-', '/Library/Caches/']

export function isEphemeralScript(script: string): boolean {
  return EPHEMERAL.some((marker) => script.includes(marker))
}

/** launchctl bootout codes meaning the job was not loaded: 0 stopped it, 3 no such process, 113 could not find service. */
const NOT_LOADED = new Set([3, 113])

/** Boots the job out. Returns true when a loaded job was stopped; throws on any real failure. */
async function bootout(uid: number, run: Runner): Promise<boolean> {
  const r = await run('launchctl', ['bootout', `gui/${uid}/${LABEL}`])
  if (r.code === 0) return true
  if (NOT_LOADED.has(r.code)) return false
  throw new Error(`launchctl bootout failed (${r.code}): ${r.stderr.trim() || r.stdout.trim()} — nothing was changed`)
}

/**
 * bootstrap exit 5 ("Input/output error") right after a bootout is a known
 * launchd race: the old job is still being torn down. One retry clears it.
 */
const BOOTSTRAP_RACE = 5
const BOOTSTRAP_RETRY_MS = 500

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

export async function install(o: {
  home: string; uid: number; node: string; script: string; every: Every; run: Runner
  /** Injected by tests so the race retry does not really sleep. */
  delay?: (ms: number) => Promise<void>
}): Promise<void> {
  const file = plistPath(o.home)
  // bootout first so a re-install replaces the loaded job; "not loaded" is the
  // normal first-install case, anything else aborts before the plist is touched.
  await bootout(o.uid, o.run)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, buildPlist(o))
  const bootstrap = () => o.run('launchctl', ['bootstrap', `gui/${o.uid}`, file])
  let r = await bootstrap()
  if (r.code === BOOTSTRAP_RACE) {
    await (o.delay ?? sleep)(BOOTSTRAP_RETRY_MS)
    r = await bootstrap()
  }
  if (r.code !== 0) {
    // A plist with nothing loaded is a half-install: status would report a
    // schedule that never runs. Move it aside so the state is plainly "off".
    await moveToTrash(o.home, file)
    const detail = r.stderr.trim() || r.stdout.trim()
    throw new Error(
      `could not start the schedule (launchctl bootstrap exited ${r.code}). Nothing is scheduled.${detail ? ` ${detail}` : ''}`,
    )
  }
}

/** Moved, never unlinked: purge's own files are recoverable like everything else it removes. */
async function moveToTrash(home: string, file: string): Promise<void> {
  const trash = path.join(home, '.Trash')
  await fs.mkdir(trash, { recursive: true })
  let dest = path.join(trash, path.basename(file))
  const taken = (p: string) => fs.lstat(p).then(() => true, () => false)
  if (await taken(dest)) {
    const stamp = Date.now()
    dest = path.join(trash, `${LABEL} ${stamp}.plist`)
    for (let n = 1; await taken(dest); n++) dest = path.join(trash, `${LABEL} ${stamp}-${n}.plist`)
  }
  await fs.rename(file, dest)
}

export async function uninstall(o: { home: string; uid: number; run: Runner }): Promise<'removed' | 'not-installed'> {
  const file = plistPath(o.home)
  const hasPlist = await fs.lstat(file).then(() => true, () => false)
  // Always boot out, even with no plist: a job left loaded by an earlier
  // failure must stay recoverable. A real failure throws before the plist moves.
  const stopped = await bootout(o.uid, o.run)
  if (!hasPlist) return stopped ? 'removed' : 'not-installed'
  await moveToTrash(o.home, file)
  return 'removed'
}

/**
 * Homebrew paths contain the version (`<prefix>/Cellar/<name>/<version>/...`)
 * and `brew cleanup` deletes old versions. The `<prefix>/opt/<name>` symlink
 * tracks the current one, so prefer it, but only when it provably resolves to
 * the same file we were given.
 */
export async function stablePath(resolved: string): Promise<string> {
  const m = resolved.match(/^(.*)\/Cellar\/([^/]+)\/[^/]+\/(.+)$/)
  if (m === null) return resolved
  const candidate = path.join(m[1] as string, 'opt', m[2] as string, m[3] as string)
  try {
    return (await fs.realpath(candidate)) === resolved ? candidate : resolved
  } catch { return resolved }
}

export async function status(home: string): Promise<
  ({ every: Every } & { node: string; script: string; pathsExist: boolean }) | null
> {
  let xml: string
  try { xml = await fs.readFile(plistPath(home), 'utf8') } catch { return null }
  const args = xml.match(/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/)?.[1]
  if (args === undefined) return null
  const strings = [...args.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => unesc(m[1] as string))
  const [node, script] = strings
  if (node === undefined || script === undefined) return null
  const every: Every = xml.includes('<key>Weekday</key>') ? 'weekly' : 'monthly'
  const exists = (p: string) => fs.stat(p).then(() => true, () => false)
  return { every, node, script, pathsExist: (await exists(node)) && (await exists(script)) }
}
