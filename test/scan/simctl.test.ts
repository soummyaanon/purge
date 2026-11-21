import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseSimctlJson, listSimulators } from '../../src/scan/simctl.ts'

const FIXTURE = JSON.stringify({
  devices: {
    'com.apple.CoreSimulator.SimRuntime.iOS-17-2': [{ udid: 'A', name: 'iPhone 15', isAvailable: true }],
    'com.apple.CoreSimulator.SimRuntime.iOS-15-0': [{ udid: 'B', name: 'iPhone 12', isAvailable: false }],
  },
})

test('parses simctl JSON into devices with readable runtimes', () => {
  assert.deepEqual(parseSimctlJson(FIXTURE), [
    { udid: 'A', name: 'iPhone 15', runtime: 'iOS 17.2', available: true },
    { udid: 'B', name: 'iPhone 12', runtime: 'iOS 15.0', available: false },
  ])
})

test('keeps simctl\'s availabilityError as the reason a device is unavailable', () => {
  const json = JSON.stringify({
    devices: {
      'com.apple.CoreSimulator.SimRuntime.iOS-15-0': [
        { udid: 'R', name: 'iPhone 12', isAvailable: false, availabilityError: 'runtime profile not found using "System" match policy' },
      ],
      'com.apple.CoreSimulator.SimRuntime.iOS-18-0': [
        { udid: 'T', name: 'iPhone 16 Pro', isAvailable: false, availabilityError: 'device type profile not found' },
      ],
    },
  })
  assert.deepEqual(parseSimctlJson(json), [
    { udid: 'R', name: 'iPhone 12', runtime: 'iOS 15.0', available: false, unavailableReason: 'runtime profile not found using "System" match policy' },
    { udid: 'T', name: 'iPhone 16 Pro', runtime: 'iOS 18.0', available: false, unavailableReason: 'device type profile not found' },
  ])
})

test('returns null for malformed simctl output', () => {
  assert.equal(parseSimctlJson('not json'), null)
  assert.equal(parseSimctlJson('{}'), null)
  const bad = JSON.stringify({ devices: { 'x.iOS-17-2': [{ name: 'n', isAvailable: true }] } })
  assert.equal(parseSimctlJson(bad), null)
})

test('listSimulators does not spawn anything when CoreSimulator has no Devices dir', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'purge-sim-'))
  assert.equal(await listSimulators(home), null)
})
