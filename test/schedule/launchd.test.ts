import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  LABEL, plistPath, buildPlist, install, uninstall, status, isEphemeralScript, type Runner,
} from '../../src/schedule/launchd.ts'

// Safety: every test uses a temp home and a recording Runner. realRunner
// (launchctl) is never called from here.
async function tmpHome(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'purge-sched-'))
}

function recorder(results: Record<string, { code: number; stderr?: string }> = {}) {
  const calls: Array<[string, string[]]> = []
  const run: Runner = async (cmd, args) => {
    calls.push([cmd, args])
    const r = results[args[0] as string] ?? { code: 0 }
    return { code: r.code, stdout: '', stderr: r.stderr ?? '' }
  }
  return { calls, run }
}

test('LABEL and plistPath', () => {
  assert.equal(LABEL, 'dev.bixai.purge')
  assert.equal(plistPath('/h'), '/h/Library/LaunchAgents/dev.bixai.purge.plist')
})

test('buildPlist weekly runs Mondays 10:00, monthly the 1st', () => {
  const w = buildPlist({ node: '/n/node', script: '/s/purge.js', every: 'weekly' })
  assert.ok(w.includes('<key>Weekday</key><integer>1</integer>'))
  assert.ok(w.includes('<key>Hour</key><integer>10</integer>'))
  assert.ok(!w.includes('<key>Day</key>'))
  const m = buildPlist({ node: '/n/node', script: '/s/purge.js', every: 'monthly' })
  assert.ok(m.includes('<key>Day</key><integer>1</integer>'))
  assert.ok(m.includes('<key>Hour</key><integer>10</integer>'))
  assert.ok(!m.includes('<key>Weekday</key>'))
})

test('buildPlist has label, null logs and XML-escaped arguments', () => {
  const p = buildPlist({ node: '/n/node', script: '/a & b/<x>/purge.js', every: 'weekly' })
  assert.ok(p.includes('<string>dev.bixai.purge</string>'))
  assert.ok(p.includes('<key>StandardOutPath</key><string>/dev/null</string>'))
  assert.ok(p.includes('<key>StandardErrorPath</key><string>/dev/null</string>'))
  assert.ok(p.includes('<string>/a &amp; b/&lt;x&gt;/purge.js</string>'))
  const block = p.match(/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/)?.[1] ?? ''
  const args = [...block.matchAll(/<string>([^<]*)<\/string>/g)].map((x) => x[1])
  assert.deepEqual(args, ['/n/node', '/a &amp; b/&lt;x&gt;/purge.js', 'schedule', 'check'])
})

test('install writes the plist and boots out then bootstraps', async () => {
  const home = await tmpHome()
  const { calls, run } = recorder()
  await install({ home, uid: 501, node: '/n/node', script: '/s/purge.js', every: 'weekly', run })
  assert.deepEqual(calls, [
    ['launchctl', ['bootout', 'gui/501/dev.bixai.purge']],
    ['launchctl', ['bootstrap', 'gui/501', plistPath(home)]],
  ])
  assert.ok((await fs.readFile(plistPath(home), 'utf8')).includes('Weekday'))
})

test('install tolerates bootout code 3 (not loaded) but throws bootstrap stderr', async () => {
  const home = await tmpHome()
  const ok = recorder({ bootout: { code: 3 } })
  await install({ home, uid: 501, node: '/n', script: '/s', every: 'weekly', run: ok.run })
  const bad = recorder({ bootstrap: { code: 5, stderr: 'Bootstrap failed: 5' } })
  await assert.rejects(
    install({ home, uid: 501, node: '/n', script: '/s', every: 'weekly', run: bad.run }),
    /Bootstrap failed: 5/,
  )
})

test('install twice leaves one plist reflecting the second cadence', async () => {
  const home = await tmpHome()
  const { run } = recorder()
  await install({ home, uid: 501, node: '/n', script: '/s', every: 'weekly', run })
  await install({ home, uid: 501, node: '/n', script: '/s', every: 'monthly', run })
  assert.deepEqual(await fs.readdir(path.dirname(plistPath(home))), ['dev.bixai.purge.plist'])
  assert.ok((await fs.readFile(plistPath(home), 'utf8')).includes('<key>Day</key>'))
})

test('uninstall boots out and moves the plist to the Trash, never deleting it', async () => {
  const home = await tmpHome()
  const { calls, run } = recorder()
  await install({ home, uid: 501, node: '/n', script: '/s', every: 'weekly', run })
  calls.length = 0
  assert.equal(await uninstall({ home, uid: 501, run }), 'removed')
  assert.deepEqual(calls, [['launchctl', ['bootout', 'gui/501/dev.bixai.purge']]])
  await assert.rejects(fs.stat(plistPath(home)))
  const trashed = (await fs.readdir(path.join(home, '.Trash'))).filter((f) => /^dev\.bixai\.purge.*\.plist$/.test(f))
  assert.equal(trashed.length, 1)
  assert.equal(await uninstall({ home, uid: 501, run }), 'not-installed')
})

test('uninstall suffixes a timestamp when the Trash already holds the name', async () => {
  const home = await tmpHome()
  const { run } = recorder()
  await fs.mkdir(path.join(home, '.Trash'), { recursive: true })
  await fs.writeFile(path.join(home, '.Trash', 'dev.bixai.purge.plist'), 'old')
  await install({ home, uid: 501, node: '/n', script: '/s', every: 'weekly', run })
  await uninstall({ home, uid: 501, run })
  const names = await fs.readdir(path.join(home, '.Trash'))
  assert.equal(names.length, 2)
  assert.equal(await fs.readFile(path.join(home, '.Trash', 'dev.bixai.purge.plist'), 'utf8'), 'old')
})

test('status is null when absent and round-trips what install wrote', async () => {
  const home = await tmpHome()
  assert.equal(await status(home), null)
  const { run } = recorder()
  const script = path.join(home, 'a & b', 'purge.js')
  await fs.mkdir(path.dirname(script), { recursive: true })
  await fs.writeFile(script, '')
  await install({ home, uid: 501, node: process.execPath, script, every: 'monthly', run })
  assert.deepEqual(await status(home), { every: 'monthly', node: process.execPath, script, pathsExist: true })
  await fs.rename(script, `${script}.gone`)
  assert.equal((await status(home))?.pathsExist, false)
})

test('isEphemeralScript flags npx caches only', () => {
  assert.equal(isEphemeralScript('/Users/x/.npm/_npx/abc/node_modules/purge-cli/dist/purge.js'), true)
  assert.equal(isEphemeralScript('/opt/homebrew/Cellar/purge/0.10.0/libexec/dist/purge.js'), false)
})
