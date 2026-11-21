import { test } from 'node:test'
import assert from 'node:assert/strict'
import { completionScript } from '../../src/ui/completions.ts'
import { COMMANDS, FLAGS } from '../../src/args.ts'
import { ALL_GROUPS, GROUP_ALIASES } from '../../src/types.ts'

const SHELLS = ['zsh', 'bash', 'fish'] as const

for (const shell of SHELLS) {
  test(`${shell} script offers every group, alias, command and flag`, () => {
    const script = completionScript(shell)
    for (const word of [...ALL_GROUPS, ...Object.keys(GROUP_ALIASES), ...COMMANDS, ...FLAGS]) {
      assert.ok(script.includes(word), `${shell} script is missing ${word}`)
    }
  })
}

test('zsh script registers for both binaries', () => {
  assert.ok(completionScript('zsh').startsWith('#compdef purge purge-cli'))
})

test('bash script registers both binaries', () => {
  const s = completionScript('bash')
  assert.match(s, /complete -F \S+ purge(\s|$)/m)
  assert.match(s, /complete -F \S+ purge-cli/)
})

test('fish script registers both binaries', () => {
  const s = completionScript('fish')
  assert.ok(s.includes('complete -c purge '))
  assert.ok(s.includes('complete -c purge-cli '))
})
