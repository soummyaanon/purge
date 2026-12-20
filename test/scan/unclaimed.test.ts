import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { findUnclaimed } from '../../src/scan/unclaimed.ts'
import { scan } from '../../src/scan/index.ts'
import { applyGuards } from '../../src/guard/index.ts'
import type { ScanContext } from '../../src/scan/scanner.ts'
import type { Candidate } from '../../src/types.ts'

const made: string[] = []
after(() => Promise.all(made.map((d) => fs.rm(d, { recursive: true, force: true }))))

async function home(): Promise<ScanContext> {
  const h = await fs.mkdtemp(path.join(os.tmpdir(), 'purge-rest-'))
  made.push(h)
  return { home: h, staleDays: 60, now: Date.now(), applicationDirs: [] }
}

async function fill(dir: string, bytes: number) {
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'blob.bin'), Buffer.alloc(bytes, 1))
}

const FLOOR = 100_000

test('reports a big folder no scanner claimed, in dot dirs and Application Support', async () => {
  const ctx = await home()
  await fill(path.join(ctx.home, '.newtool', 'data'), 300_000)
  await fill(path.join(ctx.home, 'Library', 'Application Support', 'SomeApp'), 300_000)
  const got = await findUnclaimed(ctx, [], FLOOR)
  assert.deepEqual(got.map((c) => c.label).sort(), ['.newtool', 'Library/Application Support/SomeApp'])
  assert.ok(got.every((c) => c.group === 'unclaimed' && c.bytes >= 300_000))
})

test('a folder under the floor gets no row', async () => {
  const ctx = await home()
  await fill(path.join(ctx.home, '.smalltool'), 1_000)
  assert.deepEqual(await findUnclaimed(ctx, [], FLOOR), [])
})

test('counts only what is left once claimed parts are set aside, and says so', async () => {
  const ctx = await home()
  await fill(path.join(ctx.home, '.tool', 'cache'), 400_000)
  await fill(path.join(ctx.home, '.tool', 'models'), 300_000)
  // The declared size only feeds the note (shown from 10 MB up); what is
  // left is measured on disk, with the claimed folder skipped.
  const cache: Candidate = { path: path.join(ctx.home, '.tool', 'cache'), label: '.tool/cache', group: 'caches', bytes: 64 * 1024 * 1024 }
  const [row] = await findUnclaimed(ctx, [cache], FLOOR)
  assert.ok(row, 'the unclaimed remainder was not reported')
  assert.ok(row.bytes >= 300_000 && row.bytes < 400_000, `claimed bytes were counted twice: ${row.bytes}`)
  assert.equal(row.note, '64 MB more is listed above')
})

test('a folder a scanner offers whole is never reported again', async () => {
  const ctx = await home()
  await fill(path.join(ctx.home, '.tool'), 300_000)
  const whole: Candidate = { path: path.join(ctx.home, '.tool'), label: '.tool', group: 'heavy', bytes: 300_000 }
  assert.deepEqual(await findUnclaimed(ctx, [whole], FLOOR), [])
})

test('SAFETY: never measures credential folders or the Trash', async () => {
  const ctx = await home()
  for (const d of ['.ssh', '.gnupg', '.aws', '.kube', '.docker', '.config', '.Trash']) {
    await fill(path.join(ctx.home, d), 300_000)
  }
  assert.deepEqual(await findUnclaimed(ctx, [], FLOOR), [])
})

test('ordinary home folders are never reported — only tool data is', async () => {
  const ctx = await home()
  await fill(path.join(ctx.home, 'Documents', 'thesis'), 300_000)
  await fill(path.join(ctx.home, 'Projects'), 300_000)
  assert.deepEqual(await findUnclaimed(ctx, [], FLOOR), [])
})

test('asking for unclaimed alone still knows what the other groups claim', async () => {
  const ctx = await home()
  await fill(path.join(ctx.home, '.npm', '_cacache'), 400_000)
  await fill(path.join(ctx.home, '.npm', 'mystery'), 200_000)
  const got = await scan({ ...ctx, unclaimedFloorBytes: FLOOR }, { groups: ['unclaimed'], minSizeBytes: 0 })
  assert.deepEqual(got.map((c) => [c.group, c.label]), [['unclaimed', '.npm']], 'the group filter leaked, or the row is missing')
  assert.ok((got[0]?.bytes ?? 0) < 400_000, `the npm cache was counted as unclaimed: ${got[0]?.bytes}`)
})

test('SAFETY: an unclaimed row can never be selected', async () => {
  const ctx = await home()
  const st = await fs.lstat(ctx.home)
  await fs.mkdir(path.join(ctx.home, '.newtool')) // a missing path is dropped before any verdict
  const row: Candidate = { path: path.join(ctx.home, '.newtool'), label: '.newtool', group: 'unclaimed', bytes: 5e9 }
  const [shown] = await applyGuards([row], { home: ctx.home, homeDev: st.dev, keepGlobs: [], desktopDocsSynced: false })
  assert.ok(shown)
  assert.equal(shown.selectable, false)
  assert.equal(shown.selected, false)
})
