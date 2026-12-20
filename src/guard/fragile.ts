import path from 'node:path'
import { ALLOW, type Guard } from './guard.ts'

/**
 * Paths that a scanner legitimately finds but that hold data the user cannot
 * simply regenerate. Shown, never pre-checked, always warned about.
 */
const FRAGILE: Array<[RegExp, string]> = [
  // Chrome/Chromium CacheStorage — offline PWA assets and locally cached,
  // possibly unsynced, app content.
  [/(^|\/)Service Worker$/, 'may hold offline app data'],
  // The same CacheStorage, in a partitioned site's own bucket.
  [/(^|\/)WebStorage\/[^/]+\/CacheStorage$/, 'may hold offline app data'],
  // An editor's state for one workspace: open tabs, and in Cursor the chats.
  [/(^|\/)User\/workspaceStorage\/[^/]+$/, 'editor state for a folder that is gone — includes its chat history'],
  // A running .NET app is executing out of this folder.
  [/(^|\/)\.net\/[^/]+$/, 'quit the app first — it unpacks itself again on next run'],
  // macOS fetches a video again only when that wallpaper is picked again.
  [/(^|\/)com\.apple\.wallpaper\/aerials\/videos$/, 'aerial wallpapers fall back to a still image until macOS downloads them again'],
  // Rebuilt only by reattaching that exact device on that exact OS build.
  // Lose it and you cannot symbolicate crash logs for that OS version again.
  [/(^|\/)(iOS|watchOS|tvOS|visionOS) DeviceSupport$/, 'needs the original device to rebuild'],
  // Deleting these forces a full re-sync of iCloud Drive / CloudKit state.
  [/(^|\/)Library\/Caches\/(CloudKit|com\.apple\.bird)$/, 'forces an iCloud re-sync'],
  // Regenerable, but "regenerate" means re-downloading tens of GB of weights.
  [/(^|\/)\.cache\/(huggingface|torch)$/, 'model cache — re-download is slow'],
  // Claude Code session history: --resume and rewind stop working without it.
  [/(^|\/)\.claude\/(projects|file-history)$/, 'session history — resume and rewind stop working'],
  // Codex session history: resume stops working without it.
  [/(^|\/)\.codex\/(sessions|history\.jsonl)$/, 'session history — codex resume stops working'],
  // Gemini CLI keeps /restore checkpoints and shell history here.
  [/(^|\/)\.gemini\/tmp$/, 'session checkpoints — gemini restore stops working'],
  // Scratchpads of possibly-running Claude Code sessions.
  [/^\/private\/tmp\/claude-\d+$/, 'close running Claude Code sessions first'],
]

export const fragileGuard: Guard = {
  name: 'fragile',
  check(c) {
    const resolved = path.resolve(c.path)
    for (const [rx, warning] of FRAGILE) {
      if (rx.test(resolved)) return { action: 'downgrade', warning }
    }
    return ALLOW
  },
}
