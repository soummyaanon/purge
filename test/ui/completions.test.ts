import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { completionScript } from '../../src/ui/completions.ts'
import { COMMANDS, FLAGS } from '../../src/args.ts'
import { ALL_GROUPS, GROUP_ALIASES } from '../../src/types.ts'

const SHELLS = ['zsh', 'bash', 'fish'] as const
const has = (bin: string) => spawnSync(bin, ['--version']).status === 0

/** Script text without comment lines, so a word only counts if it is live code. */
function code(script: string): string {
  return script.split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n')
}

async function tmp(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'purge-comp-'))
}

for (const shell of SHELLS) {
  test(`${shell} script offers every group, alias and command outside comments`, () => {
    const script = code(completionScript(shell))
    for (const word of [...ALL_GROUPS, ...Object.keys(GROUP_ALIASES), ...COMMANDS]) {
      assert.ok(script.includes(word), `${shell} script is missing ${word}`)
    }
  })
}

test('zsh and bash scripts list every flag; fish declares each in its own form', () => {
  for (const shell of ['zsh', 'bash'] as const) {
    const script = code(completionScript(shell))
    for (const f of FLAGS) assert.ok(script.includes(f), `${shell} missing ${f}`)
  }
  const fish = completionScript('fish')
  for (const f of FLAGS) {
    const form = f.startsWith('--') ? `-l ${f.slice(2)}` : `-s ${f.slice(1)}`
    assert.ok(fish.includes(`complete -c purge ${form}\n`), `fish missing ${form}`)
    assert.ok(fish.includes(`complete -c purge-cli ${form}\n`), `fish missing ${form} for purge-cli`)
  }
})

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

test('bash script parses and completes flags and positionals', { skip: !has('bash') }, async () => {
  const dir = await tmp()
  const file = path.join(dir, 'purge.bash')
  await fs.writeFile(file, completionScript('bash'))
  assert.equal(spawnSync('bash', ['-n', file]).status, 0)

  const drive = (word: string) => spawnSync('bash', ['-c', `
    source "${file}"
    COMP_WORDS=(purge ${word}); COMP_CWORD=1
    _purge
    echo "\${COMPREPLY[@]}"
  `], { encoding: 'utf8' }).stdout.trim()
  assert.equal(drive('--st'), '--stale-days')
  assert.equal(drive('cl'), 'claude')
  assert.equal(drive('un'), 'undo')
})

test('zsh script parses, and autoloaded from fpath registers and runs for both binaries', { skip: !has('zsh') }, async () => {
  const dir = await tmp()
  const file = path.join(dir, '_purge')
  await fs.writeFile(file, completionScript('zsh'))
  assert.equal(spawnSync('zsh', ['-n', file]).status, 0)

  const r = spawnSync('zsh', ['-f', '-c', `
    fpath=("${dir}" $fpath)
    autoload -U compinit && compinit -u -d "${dir}/zcompdump"
    print -r -- "reg:$_comps[purge]:$_comps[purge-cli]"
    # First call of the autoloaded function must complete, not just define itself.
    # compadd is the zsh builtin that needs a live completion widget, so capture its words.
    compadd() { print -r -- "added:$*" }
    words=(purge cl); CURRENT=2
    _purge
  `], { encoding: 'utf8' })
  assert.match(r.stdout, /reg:_purge:_purge/, r.stdout + r.stderr)
  assert.match(r.stdout, /added:-a positional/, r.stdout + r.stderr)
})

test('fish script parses', { skip: !has('fish') }, async () => {
  const dir = await tmp()
  const file = path.join(dir, 'purge.fish')
  await fs.writeFile(file, completionScript('fish'))
  assert.equal(spawnSync('fish', ['-n', file]).status, 0)
})

// `schedule` takes weekly|monthly|off. `check` is the hidden job entry point
// and must never be suggested.
for (const shell of SHELLS) {
  test(`${shell} script offers weekly monthly off for schedule, never check`, () => {
    const script = code(completionScript(shell))
    for (const w of ['weekly', 'monthly', 'off']) assert.ok(script.includes(w), `${shell} missing ${w}`)
    assert.ok(!/\bcheck\b/.test(script), `${shell} must not mention check`)
  })
}

test('bash completes the schedule argument', { skip: !has('bash') }, async () => {
  const dir = await tmp()
  const file = path.join(dir, 'purge.bash')
  await fs.writeFile(file, completionScript('bash'))
  const drive = (cur: string) => spawnSync('bash', ['-c', `
    source "${file}"
    COMP_WORDS=(purge schedule ${cur}); COMP_CWORD=2
    _purge
    echo "\${COMPREPLY[@]}"
  `], { encoding: 'utf8' }).stdout.trim()
  assert.equal(drive(''), 'weekly monthly off')
  assert.equal(drive('mo'), 'monthly')
})

test('zsh completes the schedule argument', { skip: !has('zsh') }, async () => {
  const dir = await tmp()
  await fs.writeFile(path.join(dir, '_purge'), completionScript('zsh'))
  const r = spawnSync('zsh', ['-f', '-c', `
    fpath=("${dir}" $fpath)
    autoload -U compinit && compinit -u -d "${dir}/zcompdump"
    compadd() { print -r -- "added:$*" }
    words=(purge schedule ""); CURRENT=3
    _purge
  `], { encoding: 'utf8' })
  assert.match(r.stdout, /added:weekly monthly off/, r.stdout + r.stderr)
})

test('fish offers the schedule argument only after schedule', () => {
  const s = completionScript('fish')
  for (const b of ['purge', 'purge-cli']) {
    assert.ok(s.includes(`complete -c ${b} -n '__fish_seen_subcommand_from schedule' -a 'weekly monthly off'\n`), b)
  }
})
