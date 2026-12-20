import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { diskUsage, diskUsageBytes } from '../../src/util/du.ts'

// Some fixtures are multi-MB; leaving them in the OS temp dir piles up fast.
const made: string[] = []
after(() => Promise.all(made.map((d) => fs.rm(d, { recursive: true, force: true }))))

async function fixture(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'purge-du-'))
  made.push(dir)
  return dir
}

test('measures allocated blocks, not logical size', async () => {
  const dir = await fixture()
  await fs.writeFile(path.join(dir, 'tiny.txt'), 'x')
  const bytes = await diskUsageBytes(dir)
  // A 1-byte file occupies at least one allocation unit on APFS.
  // If this returns 1, the implementation is wrongly using stat.size.
  assert.ok(bytes >= 4096, `expected >= 4096 allocated bytes, got ${bytes}`)
})

test('sums nested directories', async () => {
  const dir = await fixture()
  await fs.mkdir(path.join(dir, 'a', 'b'), { recursive: true })
  await fs.writeFile(path.join(dir, 'a', 'one.bin'), Buffer.alloc(100_000))
  await fs.writeFile(path.join(dir, 'a', 'b', 'two.bin'), Buffer.alloc(100_000))
  const bytes = await diskUsageBytes(dir)
  assert.ok(bytes >= 200_000, `expected >= 200000, got ${bytes}`)
})

test('does not follow symlinks out of the tree', async () => {
  const dir = await fixture()
  const outside = await fixture()
  await fs.writeFile(path.join(outside, 'big.bin'), Buffer.alloc(5_000_000))
  await fs.symlink(outside, path.join(dir, 'link'))
  const bytes = await diskUsageBytes(dir)
  assert.ok(bytes < 1_000_000, `symlink target was counted: ${bytes}`)
})

test('returns 0 for a missing path rather than throwing', async () => {
  assert.equal(await diskUsageBytes('/nonexistent/purge/path'), 0)
})

test('flags a root directory it cannot read', { skip: process.getuid?.() === 0 }, async () => {
  const dir = await fixture()
  await fs.writeFile(path.join(dir, 'f.txt'), 'x')
  await fs.chmod(dir, 0o000)
  try {
    const got = await diskUsage(dir)
    assert.equal(got.unreadable, true)
  } finally {
    await fs.chmod(dir, 0o755)
  }
})

test('an unreadable subdirectory does not flag the root', { skip: process.getuid?.() === 0 }, async () => {
  const dir = await fixture()
  const sub = path.join(dir, 'sub')
  await fs.mkdir(sub)
  await fs.writeFile(path.join(sub, 'f.txt'), 'x')
  await fs.chmod(sub, 0o000)
  try {
    const got = await diskUsage(dir)
    assert.equal(got.unreadable, false)
  } finally {
    await fs.chmod(sub, 0o755)
  }
})

// Independent serial reference walk: blocks*512, lstat only.
async function serialBytes(target: string): Promise<number> {
  const st = await fs.lstat(target)
  let total = st.blocks * 512
  if (st.isDirectory()) {
    for (const name of await fs.readdir(target)) total += await serialBytes(path.join(target, name))
  }
  return total
}

test('concurrent sizing of a wide tree matches a serial walk', async () => {
  const dir = await fixture()
  for (let d = 0; d < 20; d++) {
    const sub = path.join(dir, `d${d}`)
    await fs.mkdir(sub)
    await Promise.all(
      Array.from({ length: 100 }, (_, f) => fs.writeFile(path.join(sub, `f${f}`), Buffer.alloc((f % 7) * 3000))),
    )
  }
  await fs.symlink('/', path.join(dir, 'root-link'))
  // serialBytes counts the symlink by its own lstat blocks, so equality also
  // proves the walk never followed it into /.
  const expected = await serialBytes(dir)

  const results = await Promise.all(Array.from({ length: 8 }, () => diskUsage(dir)))
  for (const got of results) {
    assert.deepEqual(got, { bytes: expected, unreadable: false })
  }
})

// A chain deeper than any in-flight cap: if a permit were held across the
// recursive await, every permit would be parked on a waiting parent and the
// walk would never finish.
test('a directory chain deeper than the in-flight cap does not deadlock', { timeout: 10_000 }, async () => {
  const dir = await fixture()
  let leaf = dir
  for (let i = 0; i < 300; i++) leaf = path.join(leaf, 'd')
  await fs.mkdir(leaf, { recursive: true })
  await fs.writeFile(path.join(leaf, 'f.bin'), Buffer.alloc(10_000))
  const expected = await serialBytes(dir)
  const results = await Promise.all(Array.from({ length: 8 }, () => diskUsageBytes(dir)))
  assert.deepEqual(results, Array(8).fill(expected))
})

test('skipped subtrees are left out of the total', async () => {
  const dir = await fixture()
  await fs.mkdir(path.join(dir, 'keep'))
  await fs.mkdir(path.join(dir, 'counted-elsewhere', 'deep'), { recursive: true })
  await fs.writeFile(path.join(dir, 'keep', 'a.bin'), Buffer.alloc(200_000, 1))
  await fs.writeFile(path.join(dir, 'counted-elsewhere', 'deep', 'b.bin'), Buffer.alloc(400_000, 1))
  const all = (await diskUsage(dir)).bytes
  const rest = (await diskUsage(dir, new Set([path.join(dir, 'counted-elsewhere')]))).bytes
  assert.ok(all >= 600_000, `fixture not on disk: ${all}`)
  assert.ok(rest >= 200_000 && rest < 400_000, `skip was not honoured: ${rest}`)
})
