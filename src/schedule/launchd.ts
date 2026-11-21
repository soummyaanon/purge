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

/** An npx run lives in a cache that is garbage-collected: a schedule pointing there would silently die. */
export function isEphemeralScript(script: string): boolean {
  return script.includes('/_npx/')
}

export async function install(o: {
  home: string; uid: number; node: string; script: string; every: Every; run: Runner
}): Promise<void> {
  const file = plistPath(o.home)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, buildPlist(o))
  // bootout first so a re-install replaces the loaded job. It fails with code 3
  // when nothing is loaded, which is the normal first-install case.
  await o.run('launchctl', ['bootout', `gui/${o.uid}/${LABEL}`])
  const r = await o.run('launchctl', ['bootstrap', `gui/${o.uid}`, file])
  if (r.code !== 0) {
    throw new Error(`launchctl bootstrap failed (${r.code}): ${r.stderr.trim() || r.stdout.trim()}`)
  }
}

export async function uninstall(o: { home: string; uid: number; run: Runner }): Promise<'removed' | 'not-installed'> {
  const file = plistPath(o.home)
  try { await fs.lstat(file) } catch { return 'not-installed' }
  await o.run('launchctl', ['bootout', `gui/${o.uid}/${LABEL}`])
  // Moved, never unlinked: purge's own files are recoverable like everything else it removes.
  const trash = path.join(o.home, '.Trash')
  await fs.mkdir(trash, { recursive: true })
  let dest = path.join(trash, path.basename(file))
  const taken = (p: string) => fs.lstat(p).then(() => true, () => false)
  if (await taken(dest)) {
    const stamp = Date.now()
    dest = path.join(trash, `${LABEL} ${stamp}.plist`)
    for (let n = 1; await taken(dest); n++) dest = path.join(trash, `${LABEL} ${stamp}-${n}.plist`)
  }
  await fs.rename(file, dest)
  return 'removed'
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
