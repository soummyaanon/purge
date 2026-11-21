import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  LABEL, plistPath, buildPlist, install, uninstall, status, isEphemeralScript, stablePath, type Runner,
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

const noDelay = async () => {}

/** Replies to each bootstrap call from `codes` in order; everything else exits 0. */
function bootstrapSequence(codes: number[], stderr = '') {
  const calls: Array<[string, string[]]> = []
  let i = 0
  const run: Runner = async (cmd, args) => {
    calls.push([cmd, args])
    if (args[0] !== 'bootstrap') return { code: 0, stdout: '', stderr: '' }
    const code = codes[Math.min(i++, codes.length - 1)] ?? 0
    return { code, stdout: '', stderr: code === 0 ? '' : stderr }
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
    install({ home, uid: 501, node: '/n', script: '/s', every: 'weekly', run: bad.run, delay: noDelay }),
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
  const notLoaded = recorder({ bootout: { code: 3 } })
  assert.equal(await uninstall({ home, uid: 501, run: notLoaded.run }), 'not-installed')
})

test('uninstall: a real bootout failure throws and leaves the plist in place', async () => {
  const home = await tmpHome()
  await install({ home, uid: 501, node: '/n', script: '/s', every: 'weekly', run: recorder().run })
  const bad = recorder({ bootout: { code: 5, stderr: 'Boot-out failed: 5' } })
  await assert.rejects(uninstall({ home, uid: 501, run: bad.run }), /\(5\): Boot-out failed: 5.*nothing was changed/)
  assert.ok((await fs.stat(plistPath(home))).isFile())
})

test('uninstall: codes 3 and 113 mean not loaded and still move the plist', async () => {
  for (const code of [3, 113]) {
    const home = await tmpHome()
    await install({ home, uid: 501, node: '/n', script: '/s', every: 'weekly', run: recorder().run })
    assert.equal(await uninstall({ home, uid: 501, run: recorder({ bootout: { code } }).run }), 'removed')
    await assert.rejects(fs.stat(plistPath(home)))
  }
})

test('uninstall with no plist still boots out and reports removed when a loaded job was stopped', async () => {
  const home = await tmpHome()
  const { calls, run } = recorder({ bootout: { code: 0 } })
  assert.equal(await uninstall({ home, uid: 501, run }), 'removed')
  assert.deepEqual(calls, [['launchctl', ['bootout', 'gui/501/dev.bixai.purge']]])
})

test('install: a real bootout failure throws before writing the plist', async () => {
  const home = await tmpHome()
  const bad = recorder({ bootout: { code: 5, stderr: 'nope' } })
  await assert.rejects(install({ home, uid: 501, node: '/n', script: '/s', every: 'weekly', run: bad.run }), /nope/)
  await assert.rejects(fs.stat(plistPath(home)))
  assert.equal(bad.calls.length, 1)
})

test('install accepts bootout code 113 as not loaded', async () => {
  const home = await tmpHome()
  await install({ home, uid: 501, node: '/n', script: '/s', every: 'weekly', run: recorder({ bootout: { code: 113 } }).run })
  assert.ok((await fs.stat(plistPath(home))).isFile())
})

test('stablePath maps a Cellar path to opt/ when the link resolves to it', async () => {
  const prefix = await fs.realpath(await tmpHome())
  const real = path.join(prefix, 'Cellar', 'purge', '0.10.0', 'libexec')
  await fs.mkdir(real, { recursive: true })
  await fs.writeFile(path.join(real, 'x.js'), '')
  await fs.mkdir(path.join(prefix, 'opt'))
  await fs.symlink('../Cellar/purge/0.10.0', path.join(prefix, 'opt', 'purge'))
  assert.equal(await stablePath(path.join(real, 'x.js')), path.join(prefix, 'opt', 'purge', 'libexec', 'x.js'))
})

test('stablePath leaves non-Cellar paths and mismatched opt links unchanged', async () => {
  assert.equal(await stablePath('/usr/local/lib/purge.js'), '/usr/local/lib/purge.js')
  const prefix = await fs.realpath(await tmpHome())
  for (const v of ['0.10.0', '0.11.0']) {
    await fs.mkdir(path.join(prefix, 'Cellar', 'purge', v, 'libexec'), { recursive: true })
    await fs.writeFile(path.join(prefix, 'Cellar', 'purge', v, 'libexec', 'x.js'), '')
  }
  await fs.mkdir(path.join(prefix, 'opt'))
  await fs.symlink('../Cellar/purge/0.11.0', path.join(prefix, 'opt', 'purge'))
  const old = path.join(prefix, 'Cellar', 'purge', '0.10.0', 'libexec', 'x.js')
  assert.equal(await stablePath(old), old)
  // opt link missing entirely
  const lone = path.join(await fs.realpath(await tmpHome()), 'Cellar', 'a', '1', 'b.js')
  assert.equal(await stablePath(lone), lone)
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

test('isEphemeralScript flags pnpm dlx, whose cache purge itself offers pre-checked', () => {
  assert.equal(isEphemeralScript('/Users/x/Library/Caches/pnpm/dlx/abc123/node_modules/purge-cli/dist/purge.js'), true)
  // A relocated pnpm store (PNPM_HOME, XDG_CACHE_HOME) still has /pnpm/dlx/.
  assert.equal(isEphemeralScript('/Users/x/.cache/pnpm/dlx/abc123/node_modules/purge-cli/dist/purge.js'), true)
})

test('isEphemeralScript flags bunx temp installs', () => {
  assert.equal(isEphemeralScript('/private/var/folders/ab/xyz/T/bunx-501-purge-cli@latest/node_modules/purge-cli/dist/purge.js'), true)
})

test('isEphemeralScript flags anything under ~/Library/Caches', () => {
  assert.equal(isEphemeralScript('/Users/x/Library/Caches/some-runner/purge-cli/dist/purge.js'), true)
})

test('isEphemeralScript leaves global npm and Homebrew installs alone', () => {
  assert.equal(isEphemeralScript('/opt/homebrew/lib/node_modules/purge-cli/dist/purge.js'), false)
  assert.equal(isEphemeralScript('/Users/x/.nvm/versions/node/v22.18.0/lib/node_modules/purge-cli/dist/purge.js'), false)
  assert.equal(isEphemeralScript('/Users/x/Library/pnpm/global/5/node_modules/purge-cli/dist/purge.js'), false)
})

test('install retries bootstrap once after the known code-5 race, then succeeds', async () => {
  const home = await tmpHome()
  const { calls, run } = bootstrapSequence([5, 0], 'Bootstrap failed: 5: Input/output error')
  const waited: number[] = []
  await install({
    home, uid: 501, node: '/n', script: '/s', every: 'weekly', run,
    delay: async (ms) => { waited.push(ms) },
  })
  assert.equal(calls.filter(([, a]) => a[0] === 'bootstrap').length, 2)
  assert.deepEqual(waited, [500])
  assert.ok((await fs.stat(plistPath(home))).isFile(), 'the plist must stay once the retry loaded it')
})

test('SAFETY: a bootstrap that keeps failing leaves nothing half-installed', async () => {
  const home = await tmpHome()
  const { calls, run } = bootstrapSequence([5, 5], 'Bootstrap failed: 5: Input/output error')
  await assert.rejects(
    install({ home, uid: 501, node: '/n', script: '/s', every: 'weekly', run, delay: noDelay }),
    (err: Error) => {
      assert.equal(
        err.message,
        'could not start the schedule (launchctl bootstrap exited 5). Nothing is scheduled. Bootstrap failed: 5: Input/output error',
      )
      return true
    },
  )
  assert.equal(calls.filter(([, a]) => a[0] === 'bootstrap').length, 2)
  await assert.rejects(fs.stat(plistPath(home)), 'plist left behind: status would claim a schedule')
  assert.equal(await status(home), null)
  const trashed = (await fs.readdir(path.join(home, '.Trash'))).filter((f) => /^dev\.bixai\.purge.*\.plist$/.test(f))
  assert.equal(trashed.length, 1, 'the plist must be moved to the Trash, never unlinked')
})

test('a non-race bootstrap failure is not retried and says nothing is scheduled', async () => {
  const home = await tmpHome()
  const { calls, run } = bootstrapSequence([37])
  await assert.rejects(
    install({ home, uid: 501, node: '/n', script: '/s', every: 'weekly', run, delay: noDelay }),
    (err: Error) => {
      assert.equal(err.message, 'could not start the schedule (launchctl bootstrap exited 37). Nothing is scheduled.')
      return true
    },
  )
  assert.equal(calls.filter(([, a]) => a[0] === 'bootstrap').length, 1)
  await assert.rejects(fs.stat(plistPath(home)))
})
