import { ALL_GROUPS, GROUP_ALIASES, type Group } from './types.ts'

export type Options = {
  command: 'scan' | 'history' | 'undo' | 'completions' | 'schedule' | 'help' | 'version'
  /** Target of `purge completions <shell>`. */
  shell?: Shell
  /** Target of `purge schedule`. `check` is the launchd job's entry point, unlisted in help. */
  schedule?: ScheduleAction
  groups: Group[]
  apply: boolean
  /** Move to ~/.Trash instead of deleting. Recoverable with `purge undo`. */
  trash: boolean
  dryRun: boolean
  json: boolean
  last: boolean
  staleDays: number
  minSizeBytes: number
}

export type Shell = 'zsh' | 'bash' | 'fish'
export type ScheduleAction = 'weekly' | 'monthly' | 'off' | 'status' | 'check'
const SCHEDULE_ACTIONS: readonly ScheduleAction[] = ['weekly', 'monthly', 'off', 'check']
export const SHELLS: readonly Shell[] = ['zsh', 'bash', 'fish']

/** Subcommands, offered by shell completion. */
export const COMMANDS = ['history', 'undo', 'completions', 'schedule'] as const

/** Every flag the parser accepts, short forms included. Completion scripts are built from this. */
export const FLAGS: readonly string[] = [
  '-y', '--yes', '--trash', '--dry-run', '--json', '--last',
  '--stale-days', '--min-size', '-h', '--help', '-v', '--version',
]

/** Flags that consume the next word as their value. Completion offers nothing there. */
export const VALUE_FLAGS: readonly string[] = ['--stale-days', '--min-size']

const MB = 1024 * 1024

export function parseArgs(argv: string[], defaults: Partial<Options>): Options | { error: string } {
  const o: Options = {
    command: 'scan',
    groups: [],
    apply: false,
    trash: defaults.trash ?? false,
    dryRun: false,
    json: false,
    last: false,
    staleDays: defaults.staleDays ?? 60,
    minSizeBytes: defaults.minSizeBytes ?? 10 * MB,
  }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string
    switch (a) {
      case '-y': case '--yes': o.apply = true; break
      case '--trash': o.trash = true; break
      case 'undo': o.command = 'undo'; break
      case '--dry-run': o.dryRun = true; break
      case '--json': o.json = true; break
      case '--last': o.last = true; break
      case '-h': case '--help': o.command = 'help'; break
      case '-v': case '--version': o.command = 'version'; break
      case 'history': o.command = 'history'; break
      case 'completions': {
        const sh = argv[++i]
        if (!SHELLS.includes(sh as Shell)) return { error: `completions needs a shell: ${SHELLS.join(', ')}` }
        o.command = 'completions'
        o.shell = sh as Shell
        break
      }
      case 'schedule': {
        // Optional argument: bare `purge schedule` shows the current state.
        const next = argv[i + 1]
        if (next === undefined || next.startsWith('-')) { o.schedule = 'status' }
        else if (SCHEDULE_ACTIONS.includes(next as ScheduleAction)) { o.schedule = next as ScheduleAction; i++ }
        else return { error: `schedule needs one of: weekly, monthly, off (got ${next})` }
        o.command = 'schedule'
        break
      }
      case '--stale-days': {
        const n = Number(argv[++i])
        if (!Number.isFinite(n) || n < 0) return { error: '--stale-days needs a number' }
        o.staleDays = n
        break
      }
      case '--min-size': {
        const n = Number(argv[++i])
        if (!Number.isFinite(n) || n < 0) return { error: '--min-size needs a number of megabytes' }
        o.minSizeBytes = n * MB
        break
      }
      default: {
        if (a.startsWith('-')) return { error: `unknown option: ${a}` }
        const name = GROUP_ALIASES[a] ?? a
        if (!(ALL_GROUPS as string[]).includes(name)) {
          return { error: `unknown group: ${a} (try ${ALL_GROUPS.join(', ')})` }
        }
        o.groups.push(name as Group)
      }
    }
  }

  if (o.groups.length === 0) o.groups = defaults.groups ?? [...ALL_GROUPS]
  // --json is a reporting mode. It must never delete anything.
  if (o.json) { o.dryRun = true; o.apply = false }
  return o
}
