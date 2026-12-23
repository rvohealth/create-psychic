import frontEndPackageManager from '../helpers/frontEndPackageManager.js'
import { NewPsychicAppCliOptions } from '../helpers/newPsychicApp.js'
import { replacePackageManagerInFileContents } from '../helpers/replacePackageManagerInFile.js'
import safelyImportJsonFile from '../helpers/safelyImportJsonFile.js'

// The `engines.pnpm` of every pnpm project a new app has: the api and each pnpm
// client (addClientApp). A project is installed with the pnpm already on PATH,
// so its 3-day cooldown in pnpm-workspace.yaml holds only if that pnpm reads it.
// pnpm reads `minimumReleaseAge` from 10.16.0, pattern excludes such as
// `'@rvoh/*'` from 10.17.0 and exact-version excludes such as `'express@4.22.3'`
// from 10.19.0. pnpm always refuses to install under a root `engines.pnpm` it
// does not satisfy, engine-strict or not, so an older pnpm stops with an error
// naming this floor, in `new` and on every later install, instead of skipping
// the cooldown.
export const PNPM_COOLDOWN_ENGINE_RANGE = '>=10.19.0'

export default class PackagejsonBuilder {
  public static async buildAPI(appName: string, options: NewPsychicAppCliOptions) {
    const imported = (await safelyImportJsonFile('../../boilerplate/api/package.json')) as { default: object }

    // parse and stringify, since node caches this package.json import,
    // which will cause subsequent changes to this import to affect other specs
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const packagejson = {
      ...JSON.parse(JSON.stringify(imported.default)),
    }

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    packagejson.name = appName

    // The client/admin/internal wrapper scripts are FRONT-END concerns: whether to
    // forward args with `--` (npm) vs. invoke the binary directly, and which PM the
    // `{{PM_CWD}}` cross-dir command resolves to, are both properties of the
    // front-end package manager, not the API runtime. For a Deno API that's pnpm.
    const fePm = frontEndPackageManager(options)

    // The `:fspec` scripts name no port: globalSetup.ts passes `--port`, taken from the
    // host the feature specs visit. npm's end in `--` so that it reaches the front end.
    // Vite (strictPort in its generated config) and Next.js exit when that port is taken;
    // Nuxt moves to another one unless given `--strictPort`.
    //
    // Each also hands its front end the URL of the api the feature specs start, on the
    // port spec/features/setup/hooks.ts reads. The shell expands it when the script runs.
    const fspecApiUrl = 'http://localhost:${DEV_SERVER_PORT:-7778}'

    switch (options.client) {
      case 'none':
        break

      case 'nextjs':
        // npm requires `--` to forward CLI arguments to scripts (e.g. `npm run dev -- --port 3001`)
        // yarn and pnpm forward arguments automatically and can also invoke binaries like `next` directly.
        if (fePm === 'npm') {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          packagejson.scripts['client'] = `{{PM_CWD}}=../client dev -- --port 3000`
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          packagejson.scripts['client:fspec'] =
            `BROWSER=none NEXT_PUBLIC_PSYCHIC_ENV=test NEXT_PUBLIC_API_URL=${fspecApiUrl} NEXT_DIST_DIR=.next-fspec {{PM_CWD}}=../client dev --`
        } else {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          packagejson.scripts['client'] = `{{PM_CWD}}=../client next dev --port 3000`
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          packagejson.scripts['client:fspec'] =
            `BROWSER=none NEXT_PUBLIC_PSYCHIC_ENV=test NEXT_PUBLIC_API_URL=${fspecApiUrl} NEXT_DIST_DIR=.next-fspec {{PM_CWD}}=../client next dev`
        }
        break

      case 'nuxt':
        if (fePm === 'npm') {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          packagejson.scripts['client'] = `{{PM_CWD}}=../client dev -- --port 3000`
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          packagejson.scripts['client:fspec'] =
            `BROWSER=none NUXT_PUBLIC_API_URL=${fspecApiUrl} NUXT_BUILD_DIR=.nuxt-fspec {{PM_CWD}}=../client dev -- --strictPort`
        } else {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          packagejson.scripts['client'] = `{{PM_CWD}}=../client dev --port 3000`
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          packagejson.scripts['client:fspec'] =
            `BROWSER=none NUXT_PUBLIC_API_URL=${fspecApiUrl} NUXT_BUILD_DIR=.nuxt-fspec {{PM_CWD}}=../client dev --strictPort`
        }
        break

      default:
        if (fePm === 'npm') {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          packagejson.scripts['client'] = `{{PM_CWD}}=../client dev -- --port 3000`
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          packagejson.scripts['client:fspec'] =
            `BROWSER=none VITE_PSYCHIC_ENV=test VITE_API_URL=${fspecApiUrl} {{PM_CWD}}=../client dev --`
        } else {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          packagejson.scripts['client'] = `{{PM_CWD}}=../client dev --port 3000`
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          packagejson.scripts['client:fspec'] =
            `BROWSER=none VITE_PSYCHIC_ENV=test VITE_API_URL=${fspecApiUrl} {{PM_CWD}}=../client dev`
        }
    }

    switch (options.adminClient) {
      case 'none':
        break

      default:
        switch (options.adminClient) {
          case 'nextjs':
            if (fePm === 'npm') {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['admin'] = `{{PM_CWD}}=../admin dev -- --port 3001`
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['admin:fspec'] =
                `BROWSER=none NEXT_PUBLIC_PSYCHIC_ENV=test NEXT_PUBLIC_API_URL=${fspecApiUrl} NEXT_DIST_DIR=.next-fspec {{PM_CWD}}=../admin dev --`
            } else {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['admin'] = `{{PM_CWD}}=../admin next dev --port 3001`
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['admin:fspec'] =
                `BROWSER=none NEXT_PUBLIC_PSYCHIC_ENV=test NEXT_PUBLIC_API_URL=${fspecApiUrl} NEXT_DIST_DIR=.next-fspec {{PM_CWD}}=../admin next dev`
            }
            break

          case 'nuxt':
            if (fePm === 'npm') {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['admin'] = `{{PM_CWD}}=../admin dev -- --port 3001`
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['admin:fspec'] =
                `BROWSER=none NUXT_PUBLIC_API_URL=${fspecApiUrl} NUXT_BUILD_DIR=.nuxt-fspec {{PM_CWD}}=../admin dev -- --strictPort`
            } else {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['admin'] = `{{PM_CWD}}=../admin dev --port 3001`
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['admin:fspec'] =
                `BROWSER=none NUXT_PUBLIC_API_URL=${fspecApiUrl} NUXT_BUILD_DIR=.nuxt-fspec {{PM_CWD}}=../admin dev --strictPort`
            }
            break

          default:
            if (fePm === 'npm') {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['admin'] = `{{PM_CWD}}=../admin dev -- --port 3001`
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['admin:fspec'] =
                `BROWSER=none VITE_PSYCHIC_ENV=test VITE_API_URL=${fspecApiUrl} {{PM_CWD}}=../admin dev --`
            } else {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['admin'] = `{{PM_CWD}}=../admin dev --port 3001`
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['admin:fspec'] =
                `BROWSER=none VITE_PSYCHIC_ENV=test VITE_API_URL=${fspecApiUrl} {{PM_CWD}}=../admin dev`
            }
        }
    }

    switch (options.internalClient) {
      case 'none':
        break

      default:
        switch (options.internalClient) {
          case 'nextjs':
            if (fePm === 'npm') {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['internal'] = `{{PM_CWD}}=../internal dev -- --port 3002`
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['internal:fspec'] =
                `BROWSER=none NEXT_PUBLIC_PSYCHIC_ENV=test NEXT_PUBLIC_API_URL=${fspecApiUrl} NEXT_DIST_DIR=.next-fspec {{PM_CWD}}=../internal dev --`
            } else {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['internal'] = `{{PM_CWD}}=../internal next dev --port 3002`
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['internal:fspec'] =
                `BROWSER=none NEXT_PUBLIC_PSYCHIC_ENV=test NEXT_PUBLIC_API_URL=${fspecApiUrl} NEXT_DIST_DIR=.next-fspec {{PM_CWD}}=../internal next dev`
            }
            break

          case 'nuxt':
            if (fePm === 'npm') {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['internal'] = `{{PM_CWD}}=../internal dev -- --port 3002`
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['internal:fspec'] =
                `BROWSER=none NUXT_PUBLIC_API_URL=${fspecApiUrl} NUXT_BUILD_DIR=.nuxt-fspec {{PM_CWD}}=../internal dev -- --strictPort`
            } else {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['internal'] = `{{PM_CWD}}=../internal dev --port 3002`
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['internal:fspec'] =
                `BROWSER=none NUXT_PUBLIC_API_URL=${fspecApiUrl} NUXT_BUILD_DIR=.nuxt-fspec {{PM_CWD}}=../internal dev --strictPort`
            }
            break

          default:
            if (fePm === 'npm') {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['internal'] = `{{PM_CWD}}=../internal dev -- --port 3002`
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['internal:fspec'] =
                `BROWSER=none VITE_PSYCHIC_ENV=test VITE_API_URL=${fspecApiUrl} {{PM_CWD}}=../internal dev --`
            } else {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['internal'] = `{{PM_CWD}}=../internal dev --port 3002`
              // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
              packagejson.scripts['internal:fspec'] =
                `BROWSER=none VITE_PSYCHIC_ENV=test VITE_API_URL=${fspecApiUrl} {{PM_CWD}}=../internal dev`
            }
        }
    }

    if (!options.workers) {
      removeScript(packagejson, 'worker:dev')
      removeDependency(packagejson, '@rvoh/psychic-workers')
      removeDependency(packagejson, 'bullmq')
    }

    if (!options.websockets) {
      removeScript(packagejson, 'ws:dev')
      removeDependency(packagejson, '@rvoh/psychic-websockets')
      removeDependency(packagejson, '@socket.io/redis-adapter')
      removeDependency(packagejson, '@socket.io/redis-emitter')
      removeDependency(packagejson, 'socket.io')
      removeDependency(packagejson, 'socket.io-adapter')
    }

    if (!options.workers && !options.websockets) {
      removeDependency(packagejson, 'ioredis')
    }

    if (options.packageManager === 'bun' || options.packageManager === 'deno') {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access
      applyRuntimeRunners(packagejson.scripts, options.packageManager)
      // Strip Node-only toolchain vestiges: nodemon (Deno/Bun use a native `--watch`)
      // and tsx (their scripts run TS directly) are never invoked here, and engines.node
      // is meaningless for an app that doesn't run on Node. The matching nodemon.json is
      // removed in copyApiBoilerplate.
      removeDevDependency(packagejson, 'nodemon')
      removeDevDependency(packagejson, 'tsx')
      if (options.packageManager === 'bun') {
        // Bun loads the `.ts` file behind a `#` import (package.json `imports`,
        // whose targets carry no extension) only from 1.4.0; Bun 1.3 cannot start
        // the app from source. Bun itself ignores `engines.bun`; the generated CI's
        // setup-bun reads it to pick the Bun version.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        packagejson.engines = { bun: '>=1.4.0' }
      } else {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        delete packagejson.engines
      }
    }

    if (options.packageManager === 'pnpm') {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      packagejson.engines.pnpm = PNPM_COOLDOWN_ENGINE_RANGE
    }

    if (options.packageManager === 'bun') {
      // Bun runs lifecycle/postinstall scripts for a built-in allowlist of popular
      // packages (puppeteer among them) even when `trustedDependencies` is absent —
      // so its "default-deny" is NOT actually deny-all. An empty `trustedDependencies`
      // overrides that allowlist so NO dependency runs install scripts, matching the
      // block-all posture of pnpm (strictDepBuilds) / npm (ignore-scripts) / yarn. The
      // app ships no build scripts of its own; puppeteer's browser is installed
      // explicitly via `bunx puppeteer browsers install firefox`.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      packagejson.trustedDependencies = []
    }

    // When BOTH the Claude skill and the .agents (Codex) skill are installed, the
    // real tree lives at `.agents/skills/psychic-skill` and `.claude` references it.
    // A committed POSIX symlink covers the pre-install window; the `postinstall`
    // linker repairs it into a Windows junction on checkout and covers any OS where
    // the symlink didn't materialize. pnpm/yarn/bun run the root `postinstall`; npm
    // does not (its `.npmrc` `ignore-scripts=true` blocks it), so npm instead commits
    // `.claude` as a real copy and gets no linker script here. `link:skill` is the
    // manual re-run entry point. Deno's root-postinstall behavior isn't verified, so
    // it is left out until deno is offered again.
    if (
      options.claudePsychicSkill &&
      options.agentsPsychicSkill &&
      (options.packageManager === 'pnpm' ||
        options.packageManager === 'yarn' ||
        options.packageManager === 'bun')
    ) {
      const runner = options.packageManager === 'bun' ? 'bun' : 'node'
      const linkCmd = `${runner} scripts/link-psychic-skill.mjs`
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      packagejson.scripts['postinstall'] = linkCmd
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      packagejson.scripts['link:skill'] = linkCmd
    }

    // `{{PM}}` resolves to the API runtime; `{{PM_CWD}}` (front-end client wrappers)
    // resolves to the front-end PM — they diverge only for a Deno API (→ pnpm).
    // The final newline is what Prettier writes, so the app's own `prettier --check` passes.
    return replacePackageManagerInFileContents(
      JSON.stringify(packagejson, null, 2) + '\n',
      options.packageManager,
      fePm,
    )
  }
}

// The boilerplate scripts call the Node toolchain by name — `tsx`, `node`, `tsc`,
// `vitest`, `nodemon`, `cross-env` — which npm, yarn and pnpm run from
// `node_modules/.bin`. Under Bun/Deno those bare names would resolve
// to the node-shebang `.bin` shims and execute under Node, defeating the runtime
// choice, so rewrite them to run under the target runtime. The {{PM}}
// placeholder is handled separately by replacePackageManagerInFileContents.
//
// Verified shapes (runtime spike): `deno run -A` / `bun` for TS entrypoints,
// `deno run -A npm:vitest` / `bunx vitest` for specs, `deno run -A npm:typescript/tsc`
// / `bunx tsc` for builds. The watch (web:dev) and cross-env rewrites follow the
// same form; full per-script behavior under bun/deno is confirmed by the
// post-publish generated-app boot e2e.
function applyRuntimeRunners(scripts: Record<string, string>, runtime: 'bun' | 'deno'): void {
  // run a TS/JS entrypoint file.
  //
  // Bun auto-loads `.env` (and `.env.local` etc.) into the process before any
  // app code runs. That breaks `src/conf/loadEnv.ts`, which is written for the
  // node/tsx model where nothing pre-loads env: loadEnv defaults NODE_ENV to
  // `test` when unset and then calls `dotenv.config({ ..., override: false })`,
  // so the development values Bun already injected win and a bare `psy
  // db:migrate` silently targets the development DB instead of test. `--no-env-file`
  // disables Bun's auto-load so loadEnv is the single source of truth, identical
  // to node. Deno does not auto-load `.env`, so it needs no equivalent.
  const run = runtime === 'bun' ? 'bun --no-env-file' : 'deno run -A'
  // run an npm-published bin (vitest, cross-env, prettier, eslint)
  const bin = (name: string) => (runtime === 'bun' ? `bunx ${name}` : `deno run -A npm:${name}`)
  // the TypeScript compiler, which ships as the `tsc` bin of the `typescript` package
  // (`npm:tsc` is an unrelated package)
  const tsc = runtime === 'bun' ? 'bunx tsc' : 'deno run -A npm:typescript/tsc'
  // hot-reloading dev server (replaces nodemon, whose nodemon.json exec is `tsx ./src/main.ts`)
  const watch =
    runtime === 'bun' ? 'bun --no-env-file --watch src/main.ts' : 'deno run -A --watch src/main.ts'

  for (const key of Object.keys(scripts)) {
    scripts[key] = scripts[key]!.replace(/nodemon --quiet --no-stdin/g, watch)
      .replace(/\bnode --version\b/g, `${runtime} --version`)
      .replace(/\bcross-env\b/g, bin('cross-env'))
      .replace(/\bvitest\b/g, bin('vitest'))
      .replace(/\btsc\b/g, tsc)
      .replace(/\btsx /g, `${run} `)
      .replace(/\bnode \.\//g, `${run} ./`)

    // The spec runners boot the app through src/conf/loadEnv.ts with NODE_ENV
    // unset, relying on loadEnv's default-to-test. Under Bun that breaks the
    // same way `psy` does: `bunx vitest` is a fresh Bun process that auto-loads
    // `.env` (development) before loadEnv runs, and `override: false` keeps it,
    // so specs bind to the development DB. `--no-env-file` can't help here — it
    // does not propagate through `bunx` to the spawned process. Instead pin
    // NODE_ENV=test on the vitest invocation: Bun then auto-loads `.env.test`,
    // which matches what loadEnv resolves, so the two agree on the test DB.
    // Specs are always test mode, so this is a correct declaration, not a patch.
    // Deno does not auto-load `.env`, so its spec runners need no equivalent.
    if (runtime === 'bun') {
      scripts[key] = scripts[key].replace(/\bbunx vitest\b/g, 'NODE_ENV=test bunx vitest')
    }
  }

  // The bare `prettier` / `eslint` scripts are invoked via `{{PM}} <script>`; point
  // them at the runtime-native bin so they don't fall through to the Node shim.
  if (scripts['prettier'] === 'prettier') scripts['prettier'] = bin('prettier')
  if (scripts['eslint'] === 'eslint') scripts['eslint'] = bin('eslint')
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function removeDependency(packageJson: any, key: string) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
  delete packageJson.dependencies[key]
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function removeDevDependency(packageJson: any, key: string) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
  delete packageJson.devDependencies[key]
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function removeScript(packageJson: any, key: string) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
  delete packageJson.scripts[key]
}
