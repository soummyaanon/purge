import { COMMANDS, FLAGS, SHELLS, VALUE_FLAGS, type Shell } from '../args.ts'
import { ALL_GROUPS, GROUP_ALIASES } from '../types.ts'

// Hand-written on purpose: purge has zero dependencies. Every word list comes
// from the same constants the parser uses, so a new group/command/flag shows
// up in completions without touching this file.
const BINS = ['purge', 'purge-cli']
const GROUPS = [...ALL_GROUPS, ...Object.keys(GROUP_ALIASES)]
const POSITIONAL = [...COMMANDS, ...GROUPS]
// `schedule check` is the launchd job's own entry point: parsed, never suggested.
const SCHEDULE_ARGS = ['weekly', 'monthly', 'off']

function zsh(): string {
  return `#compdef ${BINS.join(' ')}
# purge completion. Install: purge completions zsh > ~/.zfunc/_purge
# with \`fpath=(~/.zfunc $fpath)\` before compinit in ~/.zshrc.

_purge() {
  local -a positional flags
  positional=(${POSITIONAL.join(' ')})
  flags=(${FLAGS.join(' ')})

  # A flag's value is a number: offer nothing rather than groups.
  case $words[CURRENT-1] in
    ${VALUE_FLAGS.join('|')}) return 1 ;;
  esac

  # Per-command sub-arguments go in a case on $words[2] here.
  if [[ $CURRENT -eq 3 && $words[2] == schedule ]]; then
    compadd ${SCHEDULE_ARGS.join(' ')}
  elif [[ $CURRENT -eq 3 && $words[2] == completions ]]; then
    compadd ${SHELLS.join(' ')}
  elif [[ $words[CURRENT] == -* ]]; then
    compadd -a flags
  else
    compadd -a positional
  fi
}

# The file body is autoloaded as _purge on first use: define the real
# function, then run it, or the first TAB does nothing.
_purge "$@"
`
}

function bash(): string {
  return `# purge completion. Install: purge completions bash > ~/.purge-completion.bash
# and add \`source ~/.purge-completion.bash\` to ~/.bashrc.

_purge() {
  local cur="\${COMP_WORDS[COMP_CWORD]}"
  local positional="${POSITIONAL.join(' ')}"
  local flags="${FLAGS.join(' ')}"

  # A flag's value is a number: offer nothing rather than groups.
  case "\${COMP_WORDS[COMP_CWORD-1]}" in
    ${VALUE_FLAGS.join('|')}) COMPREPLY=(); return ;;
  esac

  # Per-command sub-arguments go in a case on \${COMP_WORDS[1]} here.
  if [[ $COMP_CWORD -eq 2 && "\${COMP_WORDS[1]}" == schedule ]]; then
    COMPREPLY=( $(compgen -W "${SCHEDULE_ARGS.join(' ')}" -- "$cur") )
  elif [[ $COMP_CWORD -eq 2 && "\${COMP_WORDS[1]}" == completions ]]; then
    COMPREPLY=( $(compgen -W "${SHELLS.join(' ')}" -- "$cur") )
  elif [[ "$cur" == -* ]]; then
    COMPREPLY=( $(compgen -W "$flags" -- "$cur") )
  else
    COMPREPLY=( $(compgen -W "$positional" -- "$cur") )
  fi
}

${BINS.map((b) => `complete -F _purge ${b}`).join('\n')}
`
}

function fish(): string {
  const lines: string[] = [
    '# purge completion. Install: purge completions fish > ~/.config/fish/completions/purge.fish',
  ]
  for (const b of BINS) {
    lines.push(`complete -c ${b} -f`)
    // Per-command sub-arguments: add \`-n '__fish_seen_subcommand_from <cmd>'\` lines here.
    // Groups and commands, except where a command's own argument goes.
    lines.push(`complete -c ${b} -n 'not __fish_seen_subcommand_from completions schedule' -a '${POSITIONAL.join(' ')}'`)
    lines.push(`complete -c ${b} -n '__fish_seen_subcommand_from schedule' -a '${SCHEDULE_ARGS.join(' ')}'`)
    lines.push(`complete -c ${b} -n '__fish_seen_subcommand_from completions' -a '${SHELLS.join(' ')}'`)
    for (const f of FLAGS) {
      const flag = f.startsWith('--') ? `-l ${f.slice(2)}` : `-s ${f.slice(1)}`
      // -x: takes a value, offer no groups or files for it.
      lines.push(`complete -c ${b} ${flag}${VALUE_FLAGS.includes(f) ? ' -x' : ''}`)
    }
  }
  return `${lines.join('\n')}\n`
}

export function completionScript(shell: Shell): string {
  if (shell === 'zsh') return zsh()
  if (shell === 'bash') return bash()
  return fish()
}
