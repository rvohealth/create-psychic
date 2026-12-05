import FeatureSpecHooksBuilder from '../../../src/file-builders/FeatureSpecHooksBuilder.js'
import { NewPsychicAppCliOptions } from '../../../src/helpers/newPsychicApp.js'

// Builds the feature-spec hooks (spec/features/setup/hooks.ts) a generated app gets.
async function buildFeatureSpecHooks({ websockets }: { websockets: boolean }): Promise<string> {
  const options: NewPsychicAppCliOptions = {
    packageManager: 'pnpm',
    workers: false,
    websockets,
    claudePsychicSkill: false,
    agentsPsychicSkill: false,
    client: 'none',
    adminClient: 'none',
    internalClient: 'none',
    primaryKeyType: 'bigint',
  }
  return FeatureSpecHooksBuilder.build(options)
}

describe('spec/features/setup/hooks.ts in a generated app', () => {
  for (const websockets of [false, true]) {
    context(websockets ? 'with websockets' : 'without websockets', () => {
      // The generated CI workflow (CiWorkflowBuilder) uploads /tmp/screenshots as an
      // artifact when the feature-spec job fails. These hooks are the only producer of
      // those screenshots — without this block, the artifact is always empty.
      it('captures a full-page screenshot to /tmp/screenshots when a spec fails', async () => {
        const hooks = await buildFeatureSpecHooks({ websockets })
        expect(hooks).toContain(`const SCREENSHOT_DIR = '/tmp/screenshots'`)
        expect(hooks).toContain(`ctx.task.result?.state === 'fail'`)
        expect(hooks).toContain('fullPage: true')
        // the directory is created on demand (CI has no mkdir step for it)
        expect(hooks).toContain('fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })')
      })

      it('captures the screenshot before resetBrowserState wipes the page', async () => {
        const hooks = await buildFeatureSpecHooks({ websockets })
        const screenshotIndex = hooks.indexOf('page.screenshot')
        const resetIndex = hooks.indexOf('await resetBrowserState()')
        expect(screenshotIndex).toBeGreaterThan(-1)
        expect(resetIndex).toBeGreaterThan(-1)
        expect(screenshotIndex).toBeLessThan(resetIndex)
      })

      it('leaves no template placeholder behind', async () => {
        const hooks = await buildFeatureSpecHooks({ websockets })
        expect(hooks).not.toMatch(/<[A-Z_]+>/)
      })

      // Feature spec files share one process (isolate: false), and Vitest evaluates the hooks
      // again for each file, so the app and its servers start once, guarded on globalThis, and
      // are never stopped per file: a stop closes the database connections later files use, and
      // every start adds SIGINT/SIGTERM listeners to the process.
      it('starts the app and its servers once per process and never stops them per file', async () => {
        const hooks = await buildFeatureSpecHooks({ websockets })
        expect(hooks).toContain('Symbol.for(')
        expect(hooks).toContain('await (processState[APP_AND_SERVERS] ??= startAppAndServers())')
        expect(hooks.indexOf('async function startAppAndServers()')).toBeGreaterThan(-1)
        expect(hooks.indexOf('async function startAppAndServers()')).toBeLessThan(hooks.indexOf('beforeAll('))
        expect(hooks).not.toContain('server.stop()')
        expect(hooks).not.toContain('cable.stop()')
        expect(hooks).not.toContain('cable?.stop()')
      })

      // Each spec file gets a page in a fresh browser context of the browser the process
      // shares, and closes that context when it ends, leaving the browser for the next file.
      it("closes only this file's browser context in afterAll", async () => {
        const hooks = await buildFeatureSpecHooks({ websockets })
        const afterAll = hooks.slice(hooks.indexOf('\nafterAll('))
        expect(afterAll).toMatch(/^ {2}await filePage\?\.browserContext\(\)\.close\(\)$/m)
        expect(afterAll).not.toContain('browser().close()')
      })
    })
  }

  context('with websockets', () => {
    // Dream gives each spec worker its own test database, and in test websockets use
    // the in-process adapter, so the websocket server must run in the spec worker,
    // started after the api server on the port src/ws.ts uses under test.
    it('starts a live websocket server with the app, after the api server', async () => {
      const hooks = await buildFeatureSpecHooks({ websockets: true })
      expect(hooks).toMatch(/^import \{ Cable \} from '@rvoh\/psychic-websockets'$/m)
      expect(hooks).toMatch(/^import AppEnv from '#conf\/AppEnv\.js'$/m)
      expect(hooks).not.toMatch(/\blet cable\b/)
      const startAppAndServersIndex = hooks.indexOf('async function startAppAndServers()')
      const serverStartIndex = hooks.indexOf('  await new PsychicServer().start(')
      const cableStartIndex = hooks.indexOf(
        "\n  await new Cable().start(AppEnv.integer('WS_PORT', { optional: true }) || 8889)\n}\n",
      )
      expect(startAppAndServersIndex).toBeGreaterThan(-1)
      expect(serverStartIndex).toBeGreaterThan(startAppAndServersIndex)
      expect(cableStartIndex).toBeGreaterThan(serverStartIndex)
      expect(cableStartIndex).toBeLessThan(hooks.indexOf('beforeAll('))
    })
  })

  context('without websockets', () => {
    // The app has no @rvoh/psychic-websockets (PackagejsonBuilder removes it), so the
    // hooks carry no websocket server, not even commented out.
    it('has no websocket server and no reference to psychic-websockets', async () => {
      const hooks = await buildFeatureSpecHooks({ websockets: false })
      expect(hooks).not.toContain('psychic-websockets')
      expect(hooks).not.toMatch(/cable/i)
      expect(hooks).not.toContain('AppEnv')
      expect(hooks).not.toContain('WS_PORT')
    })
  })
})
