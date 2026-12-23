import { execFileSync, spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import AgentWorktreeBuilder from '../../../src/file-builders/AgentWorktreeBuilder.js'
import copyApiBoilerplate from '../../../src/helpers/new/copyApiBoilerplate.js'
import { NewPsychicAppCliOptions } from '../../../src/helpers/newPsychicApp.js'

const options: NewPsychicAppCliOptions = {
  packageManager: 'pnpm',
  runtime: 'node',
  workers: false,
  websockets: false,
  claudePsychicSkill: false,
  agentsPsychicSkill: false,
  client: 'react',
  adminClient: 'none',
  internalClient: 'none',
  primaryKeyType: 'bigint',
}

describe('scripts/agent-worktree.mjs in a generated app', () => {
  for (const client of ['react', 'none'] as const) {
    it(`is executable at the root of an app with client: ${client}`, async () => {
      await copyApiBoilerplate('howyadoin', { ...options, client })
      const { mode } = fs.statSync('howyadoin/scripts/agent-worktree.mjs')
      expect(mode & 0o111).toBe(0o111)
    })
  }

  // Everything here is refused before Postgres is needed. HOME is a temporary directory, so the
  // port reservations of the person running the specs are not involved.
  context('when it cannot create a worktree', () => {
    let root: string
    let app: string

    beforeEach(async () => {
      root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-worktree-')))
      app = path.join(root, 'app')
      fs.mkdirSync(path.join(app, 'scripts'), { recursive: true })
      fs.mkdirSync(path.join(app, 'api'))
      fs.writeFileSync(path.join(app, 'scripts', 'agent-worktree.mjs'), await AgentWorktreeBuilder.build(options))
      fs.writeFileSync(path.join(app, '.gitignore'), '.env*\n')
      git('init', '--quiet')
      git('add', '.')
      commit('init')
    })

    afterEach(() => {
      fs.rmSync(root, { recursive: true, force: true })
    })

    function git(...args: string[]) {
      return execFileSync('git', args, { cwd: app, encoding: 'utf8' })
    }

    function commit(message: string) {
      const identity = ['-c', 'user.name=spec', '-c', 'user.email=spec@example.com', '-c', 'commit.gpgsign=false']
      git(...identity, 'commit', '--quiet', '--allow-empty', '-m', message)
    }

    function expectRefusal(name: string, message: string) {
      const before = git('worktree', 'list')
      const { status, stderr } = spawnSync(
        process.execPath,
        [path.join(app, 'scripts', 'agent-worktree.mjs'), name],
        { env: { ...process.env, HOME: root }, encoding: 'utf8' },
      )
      expect(stderr).toContain(message)
      expect(status).toBe(1)
      expect(git('worktree', 'list')).toEqual(before)
    }

    it('refuses a name that could leave the parent folder', () => {
      expectRefusal('../other', 'Usage: scripts/agent-worktree.mjs <name> [teardown]')
    })

    it('says when the main checkout has no api/.env to name the database to copy', () => {
      expectRefusal('feature', `${path.join(app, 'api', '.env')} is missing`)
    })

    it('says when no checkout has api/.env.test', () => {
      fs.writeFileSync(path.join(app, 'api', '.env'), 'DB_NAME=app_development\n')
      expectRefusal('feature', `${path.join(app, 'api', '.env.test')} is missing`)
    })

    it('leaves an unrelated directory alone', () => {
      fs.mkdirSync(path.join(root, 'app-feature'))
      expectRefusal('feature', `app-feature already exists and is not a worktree of ${app}`)
    })

    it("describes an existing worktree's branch and how far behind it is", () => {
      git('worktree', 'add', '--quiet', '-b', 'agent/feature', path.join(root, 'app-feature'))
      commit('later')
      expectRefusal('feature', `app-feature already exists, on agent/feature, 1 commit(s) behind ${app}`)
    })
  })
})
