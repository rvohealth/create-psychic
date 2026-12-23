import * as prettier from 'prettier'
import AgentWorktreeBuilder from '../../../src/file-builders/AgentWorktreeBuilder.js'
import internalSrcPath from '../../../src/helpers/internalSrcPath.js'
import { NewPsychicAppCliOptions } from '../../../src/helpers/newPsychicApp.js'

const baseOptions: NewPsychicAppCliOptions = {
  packageManager: 'pnpm',
  runtime: 'node',
  workers: false,
  websockets: false,
  claudePsychicSkill: false,
  agentsPsychicSkill: false,
  client: 'none',
  adminClient: 'none',
  internalClient: 'none',
  primaryKeyType: 'bigint',
}

describe('AgentWorktreeBuilder', () => {
  describe('.build', () => {
    for (const { packageManager, runCmd } of [
      { packageManager: 'pnpm', runCmd: 'pnpm' },
      { packageManager: 'yarn', runCmd: 'yarn' },
      { packageManager: 'npm', runCmd: 'npm run' },
    ] as const) {
      it(`runs under node and calls ${packageManager}`, async () => {
        const script = await AgentWorktreeBuilder.build({ ...baseOptions, packageManager })
        expect(script).toMatch(/^#!\/usr\/bin\/env node\n/)
        expect(script).toContain(`'${runCmd}'.split(' ')`)
        expect(script).toContain(`&& ${runCmd} fspec`)
      })
    }

    it('runs under bun in a Bun app, which may have no node', async () => {
      const script = await AgentWorktreeBuilder.build({
        ...baseOptions,
        packageManager: 'bun',
        runtime: 'bun',
      })
      expect(script).toMatch(/^#!\/usr\/bin\/env -S bun --no-env-file\n/)
      expect(script).toContain("'bun run'.split(' ')")
    })

    it('finds the api at the root of an API-only app', async () => {
      expect(await AgentWorktreeBuilder.build(baseOptions)).toContain("const API = '.'")
    })

    it('finds the api in api/ when there is a front end', async () => {
      const script = await AgentWorktreeBuilder.build({ ...baseOptions, adminClient: 'react' })
      expect(script).toContain("const API = 'api'")
    })

    it('gives the websocket server a port of its own only in websocket apps', async () => {
      const withWebsockets = await AgentWorktreeBuilder.build({ ...baseOptions, websockets: true })
      expect(withWebsockets).toContain('WS_PORT: port + 1,')
      expect(await AgentWorktreeBuilder.build(baseOptions)).not.toContain('WS_PORT')
    })

    // An API-only app's own `lint` runs prettier over scripts/.
    it("is formatted the way the app's prettier wants it", async () => {
      const filepath = internalSrcPath('..', 'boilerplate', 'api', 'agent-worktree.mjs')
      const config = await prettier.resolveConfig(filepath)
      for (const websockets of [false, true]) {
        const script = await AgentWorktreeBuilder.build({ ...baseOptions, websockets })
        expect(await prettier.check(script, { ...config, filepath })).toBe(true)
      }
    })
  })
})
