import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { loadConfig } from '../src/config.ts'

async function home(body?: string): Promise<string> {
  const h = await fs.mkdtemp(path.join(os.tmpdir(), 'purge-cfg-'))
  if (body !== undefined) await fs.writeFile(path.join(h, '.purgerc'), body)
  return h
}

test('returns empty defaults when no config file exists', async () => {
  assert.deepEqual(await loadConfig(await home()), { keep: [] })
})

test('reads keep globs and numeric overrides', async () => {
  const h = await home(JSON.stringify({ keep: ['**/work/**'], staleDays: 90, minSize: 25 }))
  const c = await loadConfig(h)
  assert.deepEqual(c.keep, ['**/work/**'])
  assert.equal(c.staleDays, 90)
  assert.equal(c.minSize, 25)
})

test('expands a leading ~ in keep globs', async () => {
  const h = await home(JSON.stringify({ keep: ['~/Developer/client/**', '**/work/**'] }))
  const c = await loadConfig(h)
  assert.deepEqual(c.keep, [`${h}/Developer/client/**`, '**/work/**'])
})

test('a keep glob that could never match an absolute path is still kept verbatim', async () => {
  const h = await home(JSON.stringify({ keep: ['**/work/**'] }))
  assert.deepEqual((await loadConfig(h)).keep, ['**/work/**'])
})

test('a malformed config falls back to defaults rather than crashing', async () => {
  assert.deepEqual(await loadConfig(await home('{ not json')), { keep: [] })
})

test('ignores a keep field that is not an array of strings', async () => {
  const c = await loadConfig(await home(JSON.stringify({ keep: 'nope' })))
  assert.deepEqual(c.keep, [])
})

test('maps the legacy claude group to agents', async () => {
  const c = await loadConfig(await home(JSON.stringify({ groups: ['claude'] })))
  assert.deepEqual(c.groups, ['agents'])
})

test('a groups list of only unknown names narrows to nothing, never to everything', async () => {
  const c = await loadConfig(await home(JSON.stringify({ groups: ['bogus'] })))
  assert.deepEqual(c.groups, [], 'an explicit-but-invalid groups list must stay restrictive')
})

test('reads the trash switch', async () => {
  const c = await loadConfig(await home(JSON.stringify({ trash: true })))
  assert.equal(c.trash, true)
})

test('ignores a trash value that is not a boolean', async () => {
  const c = await loadConfig(await home(JSON.stringify({ trash: 'yes' })))
  assert.equal(c.trash, undefined)
})

test('reads the mascot switch', async () => {
  const c = await loadConfig(await home(JSON.stringify({ mascot: false })))
  assert.equal(c.mascot, false)
})

test('ignores a mascot value that is not a boolean', async () => {
  const c = await loadConfig(await home(JSON.stringify({ mascot: 'off' })))
  assert.equal(c.mascot, undefined)
})

test('reads notifyAbove and ignores negative or non-numeric values', async () => {
  assert.equal((await loadConfig(await home(JSON.stringify({ notifyAbove: 12 })))).notifyAbove, 12)
  assert.equal((await loadConfig(await home(JSON.stringify({ notifyAbove: 0 })))).notifyAbove, 0)
  assert.equal((await loadConfig(await home(JSON.stringify({ notifyAbove: -1 })))).notifyAbove, undefined)
  assert.equal((await loadConfig(await home(JSON.stringify({ notifyAbove: 'x' })))).notifyAbove, undefined)
})
