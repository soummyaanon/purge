import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pkgCacheScanner } from '../../src/scan/pkg-cache.ts'
import { xcodeScanner } from '../../src/scan/xcode.ts'
import { heavyScanner } from '../../src/scan/heavy.ts'
import type { SimDevice } from '../../src/scan/simctl.ts'
import { editorsScanner } from '../../src/scan/editors.ts'
import { browsersScanner } from '../../src/scan/browsers.ts'
import type { ScanContext } from '../../src/scan/scanner.ts'

async function fakeHome(dirs: string[]): Promise<ScanContext> {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'purge-home-'))
  for (const d of dirs) await fs.mkdir(path.join(home, d), { recursive: true })
  return { home, staleDays: 60, now: Date.now(), applicationDirs: [] }
}

test('finds package caches that exist and skips those that do not', async () => {
  const ctx = await fakeHome(['.npm/_cacache', '.bun/install/cache'])
  const got = await pkgCacheScanner.probe(ctx)
  const labels = got.map((c) => c.label).sort()
  assert.deepEqual(labels, ['bun cache', 'npm cache'])
  assert.ok(got.every((c) => c.group === 'pkg'))
})

test('finds the npx cache and the pnpm store', async () => {
  const ctx = await fakeHome(['.npm/_npx', 'Library/pnpm/store'])
  const got = await pkgCacheScanner.probe(ctx)
  const labels = got.map((c) => c.label).sort()
  assert.deepEqual(labels, ['npx cache', 'pnpm store'])
})

test('marks device support as needing the original device', async () => {
  const ctx = await fakeHome(['Library/Developer/Xcode/iOS DeviceSupport'])
  const [got] = await xcodeScanner.probe(ctx)
  assert.ok(got)
  assert.match(got.note ?? '', /exact device/)
})

test('finds Xcode derived data and device support', async () => {
  const ctx = await fakeHome([
    'Library/Developer/Xcode/DerivedData',
    'Library/Developer/Xcode/iOS DeviceSupport',
  ])
  const got = await xcodeScanner.probe(ctx)
  const labels = got.map((c) => c.label).sort()
  assert.deepEqual(labels, ['Xcode DerivedData', 'iOS DeviceSupport'])
})

test('never claims Xcode Archives', async () => {
  const ctx = await fakeHome(['Library/Developer/Xcode/Archives'])
  const got = await xcodeScanner.probe(ctx)
  assert.equal(got.length, 0, 'Archives are shipping artifacts and must never be claimed')
})

test('finds editor caches but not editor settings', async () => {
  const ctx = await fakeHome([
    'Library/Application Support/Cursor/CachedData',
    'Library/Application Support/Cursor/User',
    'Library/Application Support/Code/GPUCache',
  ])
  const got = await editorsScanner.probe(ctx)
  const paths = got.map((c) => c.path)
  assert.equal(paths.length, 2)
  assert.ok(!paths.some((p) => p.endsWith('/User')), 'editor settings must never be claimed')
})

test('finds browser caches per profile and marks service workers', async () => {
  const ctx = await fakeHome([
    'Library/Application Support/Google/Chrome/Default/Service Worker',
    'Library/Application Support/Google/Chrome/Default/GPUCache',
    'Library/Application Support/Google/Chrome/Default/Login Data',
  ])
  const got = await browsersScanner.probe(ctx)
  const sw = got.find((c) => c.path.endsWith('Service Worker'))
  assert.ok(sw, 'service worker directory not found')
  assert.equal(sw.note, 'may hold offline app data')
  assert.ok(!got.some((c) => c.path.endsWith('Login Data')), 'browser profile data must never be claimed')
})

test('finds the Go, Maven, CocoaPods, pub, NuGet, Composer and Yarn Berry caches', async () => {
  const ctx = await fakeHome([
    'go/pkg/mod/cache', '.m2/repository', '.cocoapods/repos', '.pub-cache',
    '.nuget/packages', '.composer/cache', '.yarn/berry/cache',
  ])
  const got = await pkgCacheScanner.probe(ctx)
  assert.deepEqual(got.map((c) => c.label).sort(), [
    'CocoaPods specs', 'Composer cache', 'Go module download cache', 'Maven repository',
    'NuGet packages', 'Yarn Berry cache', 'pub cache',
  ])
})

test('finds the conda package cache wherever the distribution lives', async () => {
  const ctx = await fakeHome(['miniconda3/pkgs', '.conda/pkgs'])
  const got = await pkgCacheScanner.probe(ctx)
  assert.equal(got.filter((c) => c.label === 'conda packages').length, 2)
})

test('claims SwiftUI preview simulators alongside DerivedData', async () => {
  const ctx = await fakeHome(['Library/Developer/Xcode/UserData/Previews'])
  const got = await xcodeScanner.probe(ctx)
  assert.deepEqual(got.map((c) => c.label), ['Xcode Previews'])
})

const DEVICES = 'Library/Developer/CoreSimulator/Devices'
const SIMS: SimDevice[] = [
  { udid: 'A', name: 'iPhone 15', runtime: 'iOS 17.2', available: true },
  { udid: 'B', name: 'iPhone 12', runtime: 'iOS 15.0', available: false, unavailableReason: 'runtime profile not found using "System" match policy' },
]

test('one row per simulator: unavailable runtimes are xcode junk, the rest heavy', async () => {
  const ctx = await fakeHome([`${DEVICES}/A`, `${DEVICES}/B`])
  ctx.listSimulators = async () => SIMS
  const devices = path.join(ctx.home, DEVICES)

  const xc = (await xcodeScanner.probe(ctx)).filter((c) => c.label.startsWith('iPhone'))
  assert.equal(xc.length, 1)
  assert.equal(xc[0]?.label, 'iPhone 12 (iOS 15.0)')
  assert.equal(xc[0]?.path, path.join(devices, 'B'))
  assert.equal(xc[0]?.group, 'xcode')
  assert.equal(xc[0]?.note, 'runtime no longer installed')

  const hv = await heavyScanner.probe(ctx)
  const sims = hv.filter((c) => c.label.startsWith('Simulator'))
  assert.deepEqual(sims.map((c) => [c.label, c.path]), [['Simulator iPhone 15 (iOS 17.2)', path.join(devices, 'A')]])
})

test('SAFETY: an unavailable simulator whose runtime still exists is heavy, never pre-checked junk', async () => {
  // xcode-select pointing at an older Xcode than the one that made the sim:
  // simctl says unavailable, yet the other Xcode boots it and its apps' data is real.
  const sims: SimDevice[] = [
    { udid: 'T', name: 'iPhone 16 Pro', runtime: 'iOS 18.0', available: false, unavailableReason: 'device type profile not found' },
    { udid: 'U', name: 'iPad', runtime: 'iOS 17.0', available: false },
    { udid: 'R', name: 'iPhone 12', runtime: 'iOS 15.0', available: false, unavailableReason: 'Runtime Profile Not Found' },
  ]
  const ctx = await fakeHome([`${DEVICES}/T`, `${DEVICES}/U`, `${DEVICES}/R`])
  ctx.listSimulators = async () => sims
  const devices = path.join(ctx.home, DEVICES)

  const xc = (await xcodeScanner.probe(ctx)).filter((c) => c.path.startsWith(devices))
  assert.deepEqual(xc.map((c) => [c.path, c.note]), [[path.join(devices, 'R'), 'runtime no longer installed']])

  const hv = (await heavyScanner.probe(ctx)).filter((c) => c.label.startsWith('Simulator '))
  assert.deepEqual(hv.map((c) => [c.label, c.path, c.note]), [
    ['Simulator iPhone 16 Pro (iOS 18.0)', path.join(devices, 'T'), 'unavailable: device type profile not found'],
    ['Simulator iPad (iOS 17.0)', path.join(devices, 'U'), 'unavailable (simctl gave no reason)'],
  ])
})

test('a Devices directory simctl does not list stays visible as a heavy row', async () => {
  const stray = '0A1B2C3D-0000-4000-8000-000000000001'
  const ctx = await fakeHome([`${DEVICES}/${stray}`])
  await fs.writeFile(path.join(ctx.home, DEVICES, 'device_set.plist'), '<plist/>')
  ctx.listSimulators = async () => []

  const hv = (await heavyScanner.probe(ctx)).filter((c) => c.label.startsWith('Simulator'))
  assert.deepEqual(hv.map((c) => [c.label, c.path, c.group]), [
    [`Simulator ${stray} (not listed by simctl)`, path.join(ctx.home, DEVICES, stray), 'heavy'],
  ])
  assert.equal((await xcodeScanner.probe(ctx)).filter((c) => c.path.includes(stray)).length, 0)
})

test('a listed simulator is never also offered as an unlisted directory', async () => {
  const ctx = await fakeHome([`${DEVICES}/A`, `${DEVICES}/B`])
  ctx.listSimulators = async () => SIMS
  const hv = await heavyScanner.probe(ctx)
  assert.equal(hv.filter((c) => c.label.includes('not listed by simctl')).length, 0)
})

test('a listed simulator with no directory on disk produces no row', async () => {
  const ctx = await fakeHome([`${DEVICES}/A`])
  ctx.listSimulators = async () => SIMS
  assert.equal((await xcodeScanner.probe(ctx)).filter((c) => c.label.startsWith('iPhone')).length, 0)
})

test('without a simulator list, heavy keeps the single Simulator devices row', async () => {
  for (const list of [undefined, async () => null]) {
    const ctx = await fakeHome([`${DEVICES}/A`])
    if (list) ctx.listSimulators = list
    const hv = await heavyScanner.probe(ctx)
    assert.deepEqual(hv.filter((c) => c.label.startsWith('Simulator')).map((c) => c.label), ['Simulator devices'])
    assert.equal((await xcodeScanner.probe(ctx)).filter((c) => c.label.startsWith('iPhone')).length, 0)
  }
})
