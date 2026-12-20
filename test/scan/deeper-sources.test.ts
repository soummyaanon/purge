import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { editorsScanner } from '../../src/scan/editors.ts'
import { agentsScanner } from '../../src/scan/agents.ts'
import { heavyScanner } from '../../src/scan/heavy.ts'
import { browsersScanner } from '../../src/scan/browsers.ts'
import { pkgCacheScanner } from '../../src/scan/pkg-cache.ts'
import { sysCachesScanner } from '../../src/scan/sys-caches.ts'
import { xcodeScanner } from '../../src/scan/xcode.ts'
import type { ScanContext } from '../../src/scan/scanner.ts'

const made: string[] = []
after(() => Promise.all(made.map((d) => fs.rm(d, { recursive: true, force: true }))))

async function fakeHome(dirs: string[] = []): Promise<ScanContext> {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'purge-deep-'))
  made.push(home)
  for (const d of dirs) await fs.mkdir(path.join(home, d), { recursive: true })
  return { home, staleDays: 60, now: Date.now(), applicationDirs: [] }
}

// -- editors: extensions the editor already replaced ------------------

test('claims only the extension folders the editor itself lists as obsolete', async () => {
  const ctx = await fakeHome(['.cursor/extensions/pub.ext-1.0.0', '.cursor/extensions/pub.ext-1.1.0'])
  await fs.writeFile(path.join(ctx.home, '.cursor/extensions/.obsolete'), JSON.stringify({ 'pub.ext-1.0.0': true }))
  const got = await editorsScanner.probe(ctx)
  assert.deepEqual(got.map((c) => c.path), [path.join(ctx.home, '.cursor/extensions/pub.ext-1.0.0')])
  assert.equal(got[0]?.group, 'editors')
})

test('SAFETY: without an .obsolete list no installed extension is claimed', async () => {
  const ctx = await fakeHome(['.vscode/extensions/pub.ext-1.0.0', '.vscode/extensions/pub.ext-1.1.0'])
  assert.deepEqual(await editorsScanner.probe(ctx), [])
})

test('SAFETY: an .obsolete entry cannot name a path outside the extensions folder', async () => {
  const ctx = await fakeHome(['.cursor/extensions/real-1.0.0', '.cursor/secrets', 'Documents'])
  await fs.writeFile(path.join(ctx.home, '.cursor/extensions/.obsolete'), JSON.stringify({
    '../secrets': true, '../../Documents': true, '.': true, 'real-1.0.0': false, 'gone-0.1.0': true,
  }))
  assert.deepEqual(await editorsScanner.probe(ctx), [])
})

test('a malformed .obsolete file claims nothing', async () => {
  const ctx = await fakeHome(['.cursor/extensions/pub.ext-1.0.0'])
  await fs.writeFile(path.join(ctx.home, '.cursor/extensions/.obsolete'), '{not json')
  assert.deepEqual(await editorsScanner.probe(ctx), [])
})

// -- editors: state for workspaces that are gone ----------------------

async function workspace(ctx: ScanContext, hash: string, meta: unknown) {
  const dir = path.join(ctx.home, 'Library/Application Support/Code/User/workspaceStorage', hash)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'workspace.json'), typeof meta === 'string' ? meta : JSON.stringify(meta))
  return dir
}

test('claims workspace state only when its folder under home is gone', async () => {
  const ctx = await fakeHome(['proj-alive'])
  const dead = await workspace(ctx, 'aaa', { folder: pathToFileURL(path.join(ctx.home, 'proj dead')).href })
  await workspace(ctx, 'bbb', { folder: pathToFileURL(path.join(ctx.home, 'proj-alive')).href })
  const got = await editorsScanner.probe(ctx)
  assert.deepEqual(got.map((c) => c.path), [dead])
  assert.match(got[0]?.label ?? '', /proj dead/)
  assert.match(got[0]?.note ?? '', /is gone/)
})

test('SAFETY: remote, external-drive and unreadable workspaces are left alone', async () => {
  const ctx = await fakeHome()
  await workspace(ctx, 'remote', { folder: 'vscode-remote://ssh-remote+box/home/me/proj' })
  await workspace(ctx, 'usb', { folder: 'file:///Volumes/Unplugged/proj' })
  await workspace(ctx, 'broken', '{not json')
  await workspace(ctx, 'empty', {})
  assert.deepEqual(await editorsScanner.probe(ctx), [])
})

// -- agents: old Claude Code versions ---------------------------------

async function claudeVersions(ctx: ScanContext, names: string[], current?: string) {
  const dir = path.join(ctx.home, '.local/share/claude/versions')
  await fs.mkdir(dir, { recursive: true })
  await fs.mkdir(path.join(ctx.home, '.local/bin'), { recursive: true })
  let t = Date.now() / 1000 - names.length * 1000
  for (const n of names) {
    await fs.writeFile(path.join(dir, n), 'bin')
    await fs.utimes(path.join(dir, n), t, t)
    t += 1000
  }
  if (current !== undefined) await fs.symlink(path.join(dir, current), path.join(ctx.home, '.local/bin/claude'))
  return dir
}

test('offers Claude Code versions older than the one in use', async () => {
  const ctx = await fakeHome()
  const dir = await claudeVersions(ctx, ['2.1.1', '2.1.2', '2.1.3'], '2.1.3')
  const got = (await agentsScanner.probe(ctx)).filter((c) => c.path.startsWith(dir))
  assert.deepEqual(got.map((c) => path.basename(c.path)).sort(), ['2.1.1', '2.1.2'])
  assert.match(got[0]?.note ?? '', /2\.1\.3 is the one in use/)
})

test('SAFETY: keeps the newest version too when the link points at an older one', async () => {
  const ctx = await fakeHome()
  const dir = await claudeVersions(ctx, ['2.1.1', '2.1.2', '2.1.3'], '2.1.2')
  const got = (await agentsScanner.probe(ctx)).filter((c) => c.path.startsWith(dir))
  assert.deepEqual(got.map((c) => path.basename(c.path)), ['2.1.1'])
})

test('SAFETY: with no link saying which version is live, none is offered', async () => {
  const ctx = await fakeHome()
  const dir = await claudeVersions(ctx, ['2.1.1', '2.1.2'])
  assert.deepEqual((await agentsScanner.probe(ctx)).filter((c) => c.path.startsWith(dir)), [])
})

test('SAFETY: a link pointing outside the versions folder offers nothing', async () => {
  const ctx = await fakeHome()
  const dir = await claudeVersions(ctx, ['2.1.1', '2.1.2'])
  await fs.symlink('/usr/local/bin/claude', path.join(ctx.home, '.local/bin/claude'))
  assert.deepEqual((await agentsScanner.probe(ctx)).filter((c) => c.path.startsWith(dir)), [])
})

// -- heavy: toolchains and installers ---------------------------------

test('one heavy row per installed toolchain', async () => {
  const ctx = await fakeHome([
    '.rustup/toolchains/stable-aarch64-apple-darwin', '.pyenv/versions/3.12.1', '.nvm/versions/node/v22.1.0',
    '.local/share/uv/python/cpython-3.13.0-macos-aarch64-none',
  ])
  const got = await heavyScanner.probe(ctx)
  assert.deepEqual(got.map((c) => c.label).sort(), [
    'Toolchain Rust stable-aarch64-apple-darwin', 'Toolchain nvm Node v22.1.0',
    'Toolchain pyenv Python 3.12.1', 'Toolchain uv Python cpython-3.13.0-macos-aarch64-none',
  ])
  assert.ok(got.every((c) => c.group === 'heavy' && /gentler/.test(c.note ?? '')))
})

test('installers in Downloads are heavy rows; other downloads are not touched', async () => {
  const ctx = await fakeHome(['Downloads/Folder.dmg'])
  for (const f of ['App.dmg', 'Tool.PKG', 'Xcode.xip', 'thesis.pdf', 'photos.zip']) {
    await fs.writeFile(path.join(ctx.home, 'Downloads', f), 'x')
  }
  const got = await heavyScanner.probe(ctx)
  assert.deepEqual(got.map((c) => c.label).sort(), ['Installer App.dmg', 'Installer Tool.PKG', 'Installer Xcode.xip'])
  assert.ok(got.every((c) => c.group === 'heavy'))
})

// -- browsers ---------------------------------------------------------

test('claims extension download caches and site CacheStorage, never site data', async () => {
  const chrome = 'Library/Application Support/Google/Chrome'
  const ctx = await fakeHome([
    `${chrome}/extensions_crx_cache`, `${chrome}/component_crx_cache`,
    `${chrome}/Default/WebStorage/61/CacheStorage`, `${chrome}/Default/WebStorage/61/IndexedDB`,
    `${chrome}/Default/Extensions`, `${chrome}/Default/IndexedDB`, `${chrome}/Default/Local Storage`,
  ])
  const got = await browsersScanner.probe(ctx)
  const rel = got.map((c) => path.relative(path.join(ctx.home, chrome), c.path)).sort()
  assert.deepEqual(rel, ['Default/WebStorage/61/CacheStorage', 'component_crx_cache', 'extensions_crx_cache'])
  assert.equal(got.find((c) => c.path.endsWith('CacheStorage'))?.note, 'may hold offline app data')
})

// -- pkg, caches, xcode ----------------------------------------------

test('finds version-manager downloads, cargo checkouts and unpacked .NET apps', async () => {
  const ctx = await fakeHome(['.nvm/.cache', '.cargo/git/checkouts', '.kube/cache', '.net/azmcp/abc123', '.kube/config.d'])
  const got = await pkgCacheScanner.probe(ctx)
  assert.deepEqual(got.map((c) => c.label).sort(), [
    '.NET app files (azmcp)', 'cargo git checkouts', 'kubectl cache', 'nvm downloads',
  ])
  assert.ok(got.every((c) => c.group === 'pkg'))
})

test('finds aerial wallpaper videos', async () => {
  const ctx = await fakeHome(['Library/Application Support/com.apple.wallpaper/aerials/videos'])
  const got = await sysCachesScanner.probe(ctx)
  assert.deepEqual(got.map((c) => c.label), ['Aerial wallpaper videos'])
})

test('finds Xcode test simulators and the documentation cache, still never Archives', async () => {
  const ctx = await fakeHome([
    'Library/Developer/XCTestDevices', 'Library/Developer/Xcode/DocumentationCache', 'Library/Developer/Xcode/Archives',
  ])
  const got = await xcodeScanner.probe(ctx)
  assert.deepEqual(got.map((c) => c.label).sort(), ['Xcode documentation cache', 'Xcode test simulators'])
})
