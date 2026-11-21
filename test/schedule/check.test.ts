import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { notify, notifyMessage, shouldNotify, DEFAULT_NOTIFY_ABOVE_GB } from '../../src/schedule/check.ts'
import type { Runner } from '../../src/schedule/launchd.ts'
import type { Reviewed } from '../../src/types.ts'

const GB = 1024 ** 3
// Only the fields shouldNotify reads; the rest of Reviewed is irrelevant here.
const row = (bytes: number, selected: boolean, selectable = true) =>
  ({ bytes, selected, selectable }) as unknown as Reviewed

const rows = [row(4 * GB, true), row(2 * GB, true), row(50 * GB, false), row(9 * GB, true, false)]

test('shouldNotify sums only pre-checked selectable rows against the threshold', () => {
  assert.equal(shouldNotify(rows, 5), 6 * GB)
  assert.equal(shouldNotify(rows, 10), null)
  assert.equal(shouldNotify([], 5), null)
})

test('shouldNotify treats the threshold as GiB, the unit formatBytes shows', () => {
  assert.equal(shouldNotify([row(5 * GB, true)], 5), 5 * GB)
  assert.equal(shouldNotify([row(5 * GB - 1, true)], 5), null)
})

test('default threshold is 5 GB', () => assert.equal(DEFAULT_NOTIFY_ABOVE_GB, 5))

test('notifyMessage uses the displayed size', () => {
  assert.equal(notifyMessage(6 * GB), '6.0 GB reclaimable — run purge')
})

test('notify runs osascript with exactly one display-notification argument', async () => {
  const calls: Array<[string, string[]]> = []
  const run: Runner = async (cmd, args) => { calls.push([cmd, args]); return { code: 0, stdout: '', stderr: '' } }
  await notify(notifyMessage(6 * GB), run)
  assert.deepEqual(calls, [['osascript', ['-e', 'display notification "6.0 GB reclaimable — run purge" with title "purge"']]])
})

test('notify escapes quotes and backslashes in the message', async () => {
  const calls: Array<[string, string[]]> = []
  const run: Runner = async (cmd, args) => { calls.push([cmd, args]); return { code: 0, stdout: '', stderr: '' } }
  await notify('a"b\\c', run)
  assert.equal(calls[0]![1][1], 'display notification "a\\"b\\\\c" with title "purge"')
})

test('e2e: schedule check below the threshold is silent, deletes nothing, writes no manifest', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'purge-check-'))
  const junk = path.join(home, 'proj', '.next')
  await fs.mkdir(junk, { recursive: true })
  await fs.writeFile(path.join(junk, 'chunk.js'), Buffer.alloc(2_000_000))
  const cli = path.resolve(import.meta.dirname, '..', '..', 'src', 'cli.ts')
  // 2 MB of junk vs the 5 GB default: no osascript call can happen.
  const { stdout, stderr } = await promisify(execFile)('node', [cli, 'schedule', 'check'], {
    env: { ...process.env, HOME: home }, cwd: home,
  })
  assert.equal(stdout, '')
  assert.equal(stderr, '')
  assert.equal(await fs.access(path.join(home, '.purge', 'runs')).then(() => true, () => false), false)
  assert.equal(await fs.access(junk).then(() => true, () => false), true)
})
