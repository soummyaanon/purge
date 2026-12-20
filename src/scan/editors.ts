import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { exists } from '../util/exists.ts'
import type { PathScanner, RawCandidate } from './scanner.ts'
import { subdirNames } from './enumerate.ts'

const EDITORS = ['Cursor', 'Code', 'Code - Insiders', 'Windsurf', 'VSCodium', 'Zed']

/**
 * Cache subdirectories only. 'User' (settings, keybindings, snippets) and
 * 'extensions' are deliberately absent — losing those is a bad afternoon.
 */
const SUBDIRS = [
  'CachedData', 'CachedExtensionVSIXs', 'Cache', 'GPUCache', 'Code Cache',
  'DawnGraphiteCache', 'DawnWebGPUCache', 'logs', 'CachedProfilesData',
]

/** Home dot directory holding an editor's installed extensions → its name. */
const EXTENSION_HOMES: Array<[string, string]> = [
  ['.cursor', 'Cursor'], ['.vscode', 'VS Code'], ['.vscode-insiders', 'VS Code Insiders'],
  ['.windsurf', 'Windsurf'], ['.vscode-oss', 'VSCodium'],
]

/**
 * Extension versions the editor has already replaced. When an extension
 * updates, the editor writes the old folder's name into
 * `extensions/.obsolete` and deletes the folder at a later start — which,
 * for an editor that is rarely restarted, is not soon. Only names listed
 * there are claimed: the list is the editor's own statement that the folder
 * is dead, so nothing installed is ever guessed at.
 */
async function obsoleteExtensions(home: string): Promise<RawCandidate[]> {
  const out: RawCandidate[] = []
  for (const [dot, editor] of EXTENSION_HOMES) {
    const dir = path.join(home, dot, 'extensions')
    let listed: unknown
    try {
      listed = JSON.parse(await fs.readFile(path.join(dir, '.obsolete'), 'utf8'))
    } catch {
      continue // no list, or not JSON: claim nothing
    }
    if (typeof listed !== 'object' || listed === null) continue
    for (const [name, dead] of Object.entries(listed)) {
      // A name is a folder directly inside extensions/, never a path.
      if (dead !== true || name !== path.basename(name) || name.startsWith('.')) continue
      const full = path.join(dir, name)
      if (!(await exists(full))) continue
      out.push({
        path: full, label: `${editor} extension ${name}`, group: 'editors',
        note: 'replaced by a newer version',
      })
    }
  }
  return out
}

/**
 * Per-workspace editor state whose workspace folder no longer exists. Each
 * `User/workspaceStorage/<hash>/workspace.json` records the folder it
 * belongs to. Only a local folder under home that is gone counts: a remote
 * workspace, or one on a drive that may simply be unplugged, is left alone.
 */
async function orphanedWorkspaces(home: string, editor: string): Promise<RawCandidate[]> {
  const out: RawCandidate[] = []
  const root = path.join(home, 'Library', 'Application Support', editor, 'User', 'workspaceStorage')
  for (const hash of await subdirNames(root)) {
    let folder: string
    try {
      const meta: unknown = JSON.parse(await fs.readFile(path.join(root, hash, 'workspace.json'), 'utf8'))
      const uri = typeof meta === 'object' && meta !== null
        ? (meta as Record<string, unknown>).folder ?? (meta as Record<string, unknown>).workspace
        : undefined
      if (typeof uri !== 'string' || !uri.startsWith('file://')) continue
      folder = fileURLToPath(uri)
    } catch {
      continue // unreadable or malformed: do not guess
    }
    if (!folder.startsWith(home + path.sep)) continue
    if (await exists(folder)) continue
    out.push({
      path: path.join(root, hash),
      label: `${editor} workspace state (${path.basename(folder)})`,
      group: 'editors',
      note: `~${folder.slice(home.length)} is gone`,
    })
  }
  return out
}

export const editorsScanner: PathScanner = {
  name: 'editors',
  group: 'editors',
  async probe(ctx) {
    const out: RawCandidate[] = []
    const base = path.join(ctx.home, 'Library', 'Application Support')
    for (const editor of EDITORS) {
      for (const sub of SUBDIRS) {
        const full = path.join(base, editor, sub)
        if (await exists(full)) out.push({ path: full, label: `${editor} ${sub}`, group: 'editors' })
      }
      out.push(...(await orphanedWorkspaces(ctx.home, editor)))
    }
    out.push(...(await obsoleteExtensions(ctx.home)))
    return out
  },
}
