import path from 'node:path'
import { exists } from '../util/exists.ts'
import type { PathScanner, RawCandidate } from './scanner.ts'
import { subdirNames } from './enumerate.ts'

/**
 * Relative to home → label. Every one of these is re-downloaded on demand.
 * Exported so the generic `caches` scanner can skip what is claimed here.
 */
export const PKG_CACHE_PATHS: Array<[string, string]> = [
  ['.npm/_cacache', 'npm cache'],
  ['.npm/_npx', 'npx cache'],
  // The parent of the versioned v3/v10/... store dirs, so every pnpm works.
  // Projects keep working: their node_modules hard-link the same inodes.
  ['Library/pnpm/store', 'pnpm store'],
  ['.bun/install/cache', 'bun cache'],
  ['Library/Caches/ms-playwright', 'playwright browsers'],
  ['Library/Caches/electron', 'electron downloads'],
  ['Library/Caches/node-gyp', 'node-gyp headers'],
  ['Library/Caches/Homebrew', 'homebrew cache'],
  ['Library/Caches/Yarn', 'yarn cache'],
  ['Library/Caches/deno', 'deno cache'],
  ['.cargo/registry/cache', 'cargo registry cache'],
  ['.gradle/caches', 'gradle cache'],
  // Only the download half of the Go module cache. The extracted modules
  // under ~/go/pkg/mod/<module>@<ver> are made read-only by the go tool and
  // a partial rm would leave a cache Go itself cannot repair — `go clean
  // -modcache` is the tool for those.
  ['go/pkg/mod/cache', 'Go module download cache'],
  ['.m2/repository', 'Maven repository'],
  ['.cocoapods/repos', 'CocoaPods specs'],
  ['.pub-cache', 'pub cache'],
  ['.nuget/packages', 'NuGet packages'],
  ['.composer/cache', 'Composer cache'],
  ['.yarn/berry/cache', 'Yarn Berry cache'],
  // conda's package cache. Environments hard-link into it, so their files
  // survive its removal; `conda clean --all` does the same thing.
  ['miniconda3/pkgs', 'conda packages'],
  ['anaconda3/pkgs', 'conda packages'],
  ['miniforge3/pkgs', 'conda packages'],
  ['mambaforge/pkgs', 'conda packages'],
  ['.conda/pkgs', 'conda packages'],
  ['.npm/_logs', 'npm logs'],
  // Where pnpm kept its store before it moved under ~/Library.
  ['.pnpm-store', 'pnpm store (old location)'],
  ['.gradle/wrapper/dists', 'Gradle wrapper downloads'],
  // Working copies cargo checks out again from ~/.cargo/git/db, and crate
  // sources it unpacks again from the registry cache.
  ['.cargo/git/checkouts', 'cargo git checkouts'],
  ['.cargo/registry/src', 'cargo registry sources'],
  ['.nvm/.cache', 'nvm downloads'],
  ['.pyenv/cache', 'pyenv downloads'],
  ['.rbenv/cache', 'rbenv downloads'],
  ['.bundle/cache', 'Bundler cache'],
  ['.ivy2/cache', 'Ivy cache'],
  ['.terraform.d/plugin-cache', 'Terraform plugin cache'],
  // The only parts of ~/.kube that are not credentials or config.
  ['.kube/cache', 'kubectl cache'],
  ['.kube/http-cache', 'kubectl HTTP cache'],
]

export const pkgCacheScanner: PathScanner = {
  name: 'pkg-cache',
  group: 'pkg',
  async probe(ctx) {
    const out: RawCandidate[] = []
    for (const [rel, label] of PKG_CACHE_PATHS) {
      const full = path.join(ctx.home, rel)
      if (await exists(full)) out.push({ path: full, label, group: 'pkg' })
    }
    // A single-file .NET app unpacks itself into ~/.net/<app>/<hash> and
    // does so again whenever the folder is missing; every update leaves the
    // previous hash behind. Offered per app, and downgraded by the fragile
    // guard because the app may be running from it right now.
    const dotnet = path.join(ctx.home, '.net')
    for (const app of await subdirNames(dotnet)) {
      out.push({ path: path.join(dotnet, app), label: `.NET app files (${app})`, group: 'pkg', note: 'unpacked again on next run' })
    }
    return out
  },
}
