import { readFileSync } from 'fs'
import { join } from 'path'

interface PackageJson {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

// Reads the static boilerplate package.json (copied verbatim into generated apps).
function readBoilerplatePackageJson(): PackageJson {
  const path = join(process.cwd(), 'boilerplate', 'api', 'package.json')
  return JSON.parse(readFileSync(path, 'utf8')) as PackageJson
}

describe('boilerplate/api/package.json', () => {
  it('declares no dependency in both `dependencies` and `devDependencies`', () => {
    // npm/pnpm/yarn silently dedupe such a duplicate, but bun warns on it during install.
    const pkg = readBoilerplatePackageJson()
    const deps = Object.keys(pkg.dependencies ?? {})
    const devDeps = Object.keys(pkg.devDependencies ?? {})
    const duplicates = deps.filter(dep => devDeps.includes(dep))
    expect(duplicates).toEqual([])
  })

  it('pins @koa/router and express', () => {
    const pkg = readBoilerplatePackageJson()

    expect(pkg.dependencies?.['@koa/router']).toBe('^15.7.0')
    expect(pkg.devDependencies?.express).toBe('4.22.3')
  })

  // Minimums rather than exact ranges, so raising a floor to a newer release needs no spec edit.
  it.each([
    // the first release with the `importAliasPrefix` setting, and the range psychic 3.18 peers
    ['@rvoh/dream', [2, 40, 0]],
    // the first release that forwards `psy.set('importExtension' | 'importAliasPrefix')` to Dream
    ['@rvoh/psychic', [3, 18, 0]],
    // the first release that closes the race between the template's `ws:connect` await and `Ws.register`
    ['@rvoh/psychic-websockets', [3, 5, 3]],
    // the first release with the `requireBackgroundableDecorator` setting the workers initializer sets
    ['@rvoh/psychic-workers', [2, 12, 0]],
    // psychic-workers' BullMQ 6 peer floor; BullMQ 6 also drops the deprecated cron-parser 4
    ['bullmq', [6, 7, 4]],
    // the ioredis major `init` installs, so `new` and `init` give the same one
    ['ioredis', [6, 0, 0]],
    // the first release with `newPageInSharedBrowser`, which spec/features/setup/getPage.ts calls
    ['@rvoh/psychic-spec-helpers', [3, 8, 0]],
    // the first release that declares the dream matchers on Vitest 5's `Matchers`, which
    // psychic-spec-helpers 3.8.0 leaves to it; on 2.5.0, `expect.not.toBeWithin(...)` does not compile
    ['@rvoh/dream-spec-helpers', [2, 6, 0]],
    // the template's configs set `isolate: false`, which needs Vitest 5: on Vitest 4 a setup file
    // listed as `.js` runs only for each worker's first spec file, vitest#11073
    ['vitest', [5, 1, 2]],
  ] as const)('floors %s at a caret range no lower than %j', (name, [minMajor, minMinor, minPatch]) => {
    const pkg = readBoilerplatePackageJson()
    const range = pkg.dependencies?.[name] ?? pkg.devDependencies?.[name]
    const match = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range ?? '')
    expect(match, `${name} is "${range}"`).not.toBeNull()

    const [major = -1, minor = -1, patch = -1] = (match ?? []).slice(1).map(Number)
    expect(major, `${name} is "${range}"`).toBe(minMajor)
    expect(minor > minMinor || (minor === minMinor && patch >= minPatch), `${name} is "${range}"`).toBe(true)
  })
})
