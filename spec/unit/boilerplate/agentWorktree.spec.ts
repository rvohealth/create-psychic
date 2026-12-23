import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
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

function bunAvailable() {
  return !spawnSync('bun', ['--version']).error
}

describe('scripts/agent-worktree.mjs in a generated app', () => {
  for (const client of ['react', 'none'] as const) {
    it(`is executable at the root of an app with client: ${client}`, async () => {
      await copyApiBoilerplate('howyadoin', { ...options, client })
      const { mode } = fs.statSync('howyadoin/scripts/agent-worktree.mjs')
      expect(mode & 0o111).toBe(0o111)
    })
  }

  // HOME is a temporary directory, so the port reservations of the person running the specs are not
  // involved, and without a reservation the script has no databases to drop: none of this needs Postgres.
  context('in a git repository', () => {
    let root: string
    let app: string
    let worktree: string

    beforeEach(async () => {
      root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-worktree-')))
      app = path.join(root, 'app')
      worktree = path.join(root, 'app-feature')
      write(path.join(app, 'scripts', 'agent-worktree.mjs'), await AgentWorktreeBuilder.build(options))
      write(path.join(app, '.gitignore'), '.env*\n')
      write(path.join(app, 'api', 'file.txt'), 'one\n')
      git(app, 'init', '--quiet', '-b', 'main')
      commit(app, 'init')
    })

    afterEach(() => {
      fs.rmSync(root, { recursive: true, force: true })
    })

    function env() {
      return {
        ...process.env,
        HOME: root,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'spec',
        GIT_AUTHOR_EMAIL: 'spec@example.com',
        GIT_COMMITTER_NAME: 'spec',
        GIT_COMMITTER_EMAIL: 'spec@example.com',
        PATH: `${path.join(root, 'bin')}:${process.env.PATH}`,
      }
    }

    function git(cwd: string, ...args: string[]) {
      return execFileSync('git', args, { cwd, encoding: 'utf8', env: env(), stdio: 'pipe' }).trim()
    }

    function write(file: string, text: string) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
    }

    function commit(cwd: string, message: string) {
      git(cwd, 'add', '.')
      git(cwd, 'commit', '--quiet', '--allow-empty', '-m', message)
    }

    function run(...args: string[]) {
      return runIn(app, ...args)
    }

    function runIn(checkout: string, ...args: string[]) {
      return spawnSync(process.execPath, [path.join(checkout, 'scripts', 'agent-worktree.mjs'), ...args], {
        env: env(),
        encoding: 'utf8',
      })
    }

    function read(...file: string[]) {
      return fs.readFileSync(path.join(...file), 'utf8')
    }

    function expectRefusal(args: string[], ...messages: string[]) {
      const state = () => [git(app, 'worktree', 'list'), git(app, 'branch')]
      const before = state()
      const { status, stderr } = run(...args)
      for (const message of messages) expect(stderr).toContain(message)
      expect(status).toBe(1)
      expect(state()).toEqual(before)
    }

    describe('create', () => {
      it('refuses a name that could leave the parent folder', () => {
        expectRefusal(['../other'], 'Usage: scripts/agent-worktree.mjs <name> [teardown [--discard]]')
      })

      it('says when the main checkout has no api/.env to name the database to copy', () => {
        expectRefusal(['feature'], `${path.join(app, 'api', '.env')} is missing`)
      })

      it('says when no checkout has api/.env.test', () => {
        write(path.join(app, 'api', '.env'), 'DB_NAME=app_development\n')
        expectRefusal(['feature'], `${path.join(app, 'api', '.env.test')} is missing`)
      })

      it('leaves an unrelated directory alone', () => {
        fs.mkdirSync(worktree)
        expectRefusal(['feature'], `app-feature already exists and is not a worktree of ${app}`)
      })

      it("describes an existing worktree's branch and how far behind it is", () => {
        git(app, 'worktree', 'add', '--quiet', '-b', 'agent/feature', worktree)
        commit(app, 'later')
        expectRefusal(['feature'], `app-feature already exists, on agent/feature, 1 commit(s) behind ${app}`)
      })
    })

    describe('teardown', () => {
      beforeEach(() => {
        git(app, 'worktree', 'add', '--quiet', '-b', 'agent/feature', worktree)
      })

      function expectRemoved(...args: string[]) {
        const { status, stderr } = run('feature', 'teardown', ...args)
        expect(stderr).toEqual('')
        expect(status).toBe(0)
        expect(fs.existsSync(worktree)).toBe(false)
        expect(git(app, 'branch', '--list', 'agent/feature')).toEqual('')
      }

      function expectStopped(...messages: string[]) {
        expectRefusal(['feature', 'teardown'], ...messages, 'Nothing was removed', 'teardown --discard')
        expect(fs.existsSync(worktree)).toBe(true)
      }

      function addOrigin() {
        git(root, 'init', '--quiet', '--bare', '-b', 'main', 'origin.git')
        git(app, 'remote', 'add', 'origin', path.join(root, 'origin.git'))
        git(app, 'push', '--quiet', 'origin', 'main')
        git(app, 'remote', 'set-head', 'origin', 'main')
      }

      function change(cwd: string, text: string, message = text.trim()) {
        write(path.join(cwd, 'api', 'file.txt'), text)
        commit(cwd, message)
      }

      function squashMerge() {
        git(app, 'merge', '--quiet', '--squash', 'agent/feature')
        commit(app, 'squashed')
        git(app, 'push', '--quiet', 'origin', 'main')
      }

      // Stands in for GitHub's CLI, which is the boundary these specs do not cross.
      function fakeGh(pullRequests: { headRefOid: string; commits: { oid: string }[] }[]) {
        const gh = path.join(root, 'bin', 'gh')
        write(
          gh,
          `#!/bin/sh
case "$*" in
  "repo view --json defaultBranchRef") echo '{"defaultBranchRef":{"name":"main"}}' ;;
  "pr list --state merged --head agent/feature --base main --json headRefOid,commits") echo '${JSON.stringify(pullRequests)}' ;;
  *) exit 1 ;;
esac
`,
        )
        fs.chmodSync(gh, 0o755)
      }

      function setBeforeTeardown(body: string) {
        const script = path.join(app, 'scripts', 'agent-worktree.mjs')
        const hook = `function beforeTeardown(directory) { ${body} }`
        write(script, read(script).replace('function beforeTeardown(directory) {}', () => hook))
      }

      it('removes an untouched worktree, with unpushed commits in the main checkout and no remote', () => {
        expectRemoved()
      })

      it('stops for uncommitted and untracked files, which --discard deletes', () => {
        write(path.join(worktree, 'api', 'file.txt'), 'edited\n')
        write(path.join(worktree, 'new.txt'), 'new\n')
        expectStopped(' M api/file.txt', '?? new.txt')
        expectRemoved('--discard')
      })

      it('stops for commits that are nowhere else, which --discard deletes', () => {
        change(worktree, 'mine\n')
        expectStopped('Commits on agent/feature that do not look merged or pushed', 'mine')
        expectRemoved('--discard')
      })

      it('keeps commits that two branches share when both are torn down at once', async () => {
        change(worktree, 'mine\n')
        const tip = git(worktree, 'rev-parse', 'HEAD')
        git(app, 'worktree', 'add', '--quiet', '-b', 'agent/twin', path.join(root, 'app-twin'), tip)
        // Neither goes on until both have found the commit on the other's branch.
        const wait = 'touch "$0.ready"; for i in $(seq 50); do ls ../app-feature.ready ../app-twin.ready && break; sleep 0.1; done'
        setBeforeTeardown(`run('sh', ['-c', ${JSON.stringify(wait)}, directory], { stdio: 'ignore' })`)

        const script = path.join(app, 'scripts', 'agent-worktree.mjs')
        const teardowns = ['feature', 'twin'].map(name =>
          once(spawn(process.execPath, [script, name, 'teardown'], { env: env() }), 'close'),
        )
        await Promise.all(teardowns)
        expect(git(app, 'branch', '--contains', tip)).not.toEqual('')
      })

      it('stops for commits that only a detached main checkout has too', () => {
        change(worktree, 'mine\n')
        git(app, 'switch', '--quiet', '--detach', 'agent/feature')
        expectStopped('Commits on agent/feature that do not look merged or pushed', ' mine\n')
      })

      it('stops for work that beforeTeardown leaves behind', () => {
        setBeforeTeardown("run('touch', [join(directory, 'hook.txt')])")
        expectStopped('?? hook.txt')
      })

      it('stops for a worktree that is not on a branch, which --discard deletes', () => {
        git(worktree, 'switch', '--quiet', '--detach')
        expectStopped('is not on a branch')
        expectRemoved('--discard')
      })

      it('does not remove a locked worktree, even with --discard', () => {
        git(app, 'worktree', 'lock', worktree)
        expectRefusal(['feature', 'teardown', '--discard'], 'worktree unlock')
        expect(fs.existsSync(worktree)).toBe(true)
      })

      it('does not remove a directory that is not a worktree of this repository, even with --discard', () => {
        git(app, 'worktree', 'remove', worktree)
        write(path.join(worktree, 'precious.txt'), '')
        expectRefusal(['feature', 'teardown', '--discard'], 'is not a worktree of')
        expect(fs.existsSync(path.join(worktree, 'precious.txt'))).toBe(true)
      })

      it('keeps another branch checked out in the worktree, and still checks its own', () => {
        change(worktree, 'mine\n')
        git(worktree, 'switch', '--quiet', '-c', 'other', 'main')
        expectStopped('Commits on agent/feature')
        expectRemoved('--discard')
        expect(git(app, 'branch', '--list', 'other')).toContain('other')
      })

      it('finishes when the directory was deleted by hand', () => {
        fs.rmSync(worktree, { recursive: true })
        expectRemoved()
        expect(git(app, 'worktree', 'list').split('\n')).toHaveLength(1)
      })

      it('counts a pushed branch as safe only while it is still on the remote', () => {
        addOrigin()
        change(worktree, 'mine\n')
        git(worktree, 'push', '--quiet', 'origin', 'agent/feature')
        git(path.join(root, 'origin.git'), 'branch', '-m', 'agent/feature', 'elsewhere')
        git(path.join(root, 'origin.git'), 'branch', '-D', 'elsewhere')
        expectStopped('mine')
        git(worktree, 'push', '--quiet', 'origin', 'agent/feature')
        expectRemoved()
      })

      it('recognizes a squash merge after main has changed the same lines again', () => {
        addOrigin()
        change(worktree, 'two\n')
        change(worktree, 'three\n')
        squashMerge()
        change(app, 'four\n')
        git(app, 'push', '--quiet', 'origin', 'main')
        expectRemoved()
      })

      it('stops for a commit made after the squash merge', () => {
        addOrigin()
        change(worktree, 'two\n')
        squashMerge()
        change(worktree, 'later\n')
        expectStopped('later')
      })

      it('stops when only some of the commits reached main', () => {
        addOrigin()
        change(worktree, 'two\n')
        squashMerge()
        write(path.join(worktree, 'second.txt'), '')
        commit(worktree, 'second')
        commit(app, 'empty commit on main')
        git(app, 'push', '--quiet', 'origin', 'main')
        expectStopped('second')
      })

      it('stops for a commit and its revert that were never merged', () => {
        addOrigin()
        change(worktree, 'two\n')
        git(worktree, 'revert', '--no-edit', 'HEAD')
        commit(app, 'empty commit on main')
        git(app, 'push', '--quiet', 'origin', 'main')
        expectStopped('Revert')
      })

      it("asks GitHub for a merged pull request that has the branch's latest commit", () => {
        change(worktree, 'mine\n')
        const tip = git(worktree, 'rev-parse', 'HEAD')
        fakeGh([{ headRefOid: 'other', commits: [{ oid: 'other' }] }])
        expectStopped('mine')
        fakeGh([{ headRefOid: tip, commits: [] }])
        expectRemoved()
      })

      it('saves new env vars exactly as written, in the main checkout and the other worktrees', () => {
        const other = path.join(root, 'app-other')
        git(app, 'worktree', 'add', '--quiet', '-b', 'agent/other', other)
        write(path.join(root, 'shared.env'), "SAME=1\nCHANGED='main'")
        fs.symlinkSync(path.join(root, 'shared.env'), path.join(app, 'api', '.env'))
        write(path.join(other, 'api', '.env'), 'SAME=1\nCHANGED=mine\n')
        const added = 'export TOKEN="a#b" # note\nPEM="-----BEGIN\nA=1\n-----END"'
        write(
          path.join(worktree, 'api', '.env'),
          `DB_NAME=wt_feature\nSAME=1\nCHANGED='worktree'\n${added}\n`,
        )
        write(path.join(worktree, 'api', '.env.test'), 'DEV_SERVER_PORT=20000\nCORS_HOSTS=[]\n')
        write(path.join(worktree, 'client', '.env.local'), 'VITE_KEY=1\n')

        expectRemoved()
        expect(fs.lstatSync(path.join(app, 'api', '.env')).isSymbolicLink()).toBe(true)
        expect(read(app, 'api', '.env')).toEqual(
          `SAME=1\nCHANGED='main'\n\n# From worktree feature\n# CHANGED='worktree'\n${added}\n`,
        )
        expect(read(other, 'api', '.env')).toEqual(
          `SAME=1\nCHANGED=mine\n\n\n# From worktree feature\n${added}\n`,
        )
        expect(fs.existsSync(path.join(app, 'api', '.env.test'))).toBe(false)
        expect(read(app, 'client', '.env.local')).toContain('VITE_KEY=1\n')
      })

      it('saves a changed value that has quotes inside its quotes', () => {
        write(path.join(app, 'api', '.env'), 'ESCAPED="{\\"a\\":1}"\nRAW="{"a":1}"\n')
        write(path.join(worktree, 'api', '.env'), 'ESCAPED="{\\"a\\":2}"\nRAW="{"a":2}"\n')
        expectRemoved()
        expect(read(app, 'api', '.env')).toContain('\n# ESCAPED="{\\"a\\":2}"\n# RAW="{"a":2}"\n')
      })

      // Runs a teardown that does this just before it writes to the main checkout's api/.env.
      function spawnTeardown(name: string, beforeSaving: string) {
        const preload = path.join(root, `${name}.mjs`)
        const env_ = JSON.stringify(path.join(app, 'api', '.env'))
        write(
          preload,
          `import fs from 'node:fs'
const append = fs.appendFileSync
fs.appendFileSync = (file, ...rest) => {
  if (file === ${env_}) { ${beforeSaving} }
  return append(file, ...rest)
}`,
        )
        const script = path.join(app, 'scripts', 'agent-worktree.mjs')
        return spawn(process.execPath, ['--import', preload, script, name, 'teardown'], { env: env() })
      }

      it('leaves one active value when two teardowns save the same new key at once', async () => {
        const twin = path.join(root, 'app-twin')
        const other = path.join(root, 'app-other')
        git(app, 'worktree', 'add', '--quiet', '-b', 'agent/twin', twin)
        git(app, 'worktree', 'add', '--quiet', '-b', 'agent/other', other)
        write(path.join(app, 'api', '.env'), 'SAME=1\n')
        write(path.join(other, 'api', '.env'), 'SAME=1\n')
        write(path.join(worktree, 'api', '.env'), 'SAME=1\nMODE=feature\n')
        write(path.join(twin, 'api', '.env'), 'SAME=1\nMODE=twin\n')

        // Each waits a second for the other to get as far.
        const wait = (name: string) => `
          fs.writeFileSync(${JSON.stringify(path.join(root, 'saving-'))} + '${name}', '')
          const arrived = () => fs.readdirSync(${JSON.stringify(root)}).filter(file => file.startsWith('saving-'))
          for (let i = 0; i < 20 && arrived().length < 2; i++)
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)`
        const teardowns = ['feature', 'twin'].map(name => once(spawnTeardown(name, wait(name)), 'close'))
        expect((await Promise.all(teardowns)).map(([status]) => status as number)).toEqual([0, 0])

        const saved = read(app, 'api', '.env')
        const [active] = saved.match(/^MODE=.*$/m)!
        const commented = active === 'MODE=twin' ? 'MODE=feature' : 'MODE=twin'
        expect(saved.match(/^.*MODE=.*$/gm)).toEqual([active, `# ${commented}`])
        expect(read(other, 'api', '.env').match(/^.*MODE=.*$/gm)).toEqual([active])
      })

      for (const reused of [false, true]) {
        const when = reused ? ', even when another program now has its process id' : ''
        it(`finishes after a teardown that was killed while saving${when}`, async () => {
          write(path.join(worktree, 'api', '.env'), 'NEW=1\n')
          await once(spawnTeardown('feature', "process.kill(process.pid, 'SIGKILL')"), 'close')
          expect(fs.existsSync(path.join(app, 'api', '.env'))).toBe(false)

          const claim = path.join(app, '.git', 'agent-worktree-env-0')
          expect(fs.existsSync(claim)).toBe(true)
          if (reused) {
            const earlier = Date.now() / 1000 - 120
            fs.writeFileSync(claim, String(process.pid))
            fs.utimesSync(claim, earlier, earlier)
          }
          expectRemoved()
          expect(read(app, 'api', '.env')).toContain('NEW=1\n')
        })
      }
    })

    // Stand-ins for Postgres's tools and pnpm, which these specs do not reach, keep a list of databases.
    describe('databases', () => {
      let clone: string
      let failingDrop: string
      let failingDump: string
      let together: string

      beforeEach(() => {
        clone = path.join(root, 'clone', 'app')
        failingDrop = path.join(root, 'failing-drop')
        failingDump = path.join(root, 'failing-dump')
        together = path.join(root, 'together')
        write(path.join(root, 'databases'), 'app_development\n')
        for (const tool of ['psql', 'createdb', 'dropdb', 'pg_dump', 'pg_restore'])
          writeStandIn(path.join(root, 'opt', 'postgresql', 'bin', tool))
        writeStandIn(path.join(root, 'bin', 'pnpm'))

        const script = path.join(app, 'scripts', 'agent-worktree.mjs')
        const homebrew = "['/opt/homebrew/opt', '/usr/local/opt']"
        expect(read(script)).toContain(homebrew)
        write(script, read(script).replace(homebrew, JSON.stringify([path.join(root, 'opt')])))
        commit(app, 'stand-ins')
        git(root, 'clone', '--quiet', app, clone)
        for (const [checkout, host] of [
          [app, 'localhost'],
          [clone, '127.0.0.1'],
        ] as const)
          for (const [file, name] of [
            ['.env', 'app_development'],
            ['.env.test', 'app_test'],
          ] as const)
            write(path.join(checkout, 'api', file), `DB_NAME=${name}\nDB_HOST=${host}\nDB_PORT=1\n`)
      })

      // While the "together" folder exists, psql waits until two scripts have called it.
      function writeStandIn(file: string) {
        write(
          file,
          `#!/bin/sh
cd '${root}'
for last; do :; done
case "\${0##*/}" in
  psql)
    if [ -d together ]; then
      touch "together/$PPID"
      for i in $(seq 100); do [ "$(ls together | wc -l)" -gt 1 ] && break; sleep 0.1; done
    fi
    [ -e .psqlrc ] && [ "$2" != -X ] && sed 's/^/datname|/' databases || cat databases ;;
  createdb) ! grep -qx "$last" databases && echo "$last" >> databases ;;
  dropdb) [ ! -e failing-drop ] || exit 1; grep -vx "$last" databases > "databases.$$"; mv "databases.$$" databases ;;
  pg_dump) if [ "$last" = --version ]; then echo 'pg_dump (PostgreSQL) 99.1'; else [ ! -e failing-dump ]; fi ;;
  pg_restore) [ ! -e restore-errors ] || { cat restore-errors >&2; exit 1; } ;;
  pnpm) [ "$1" = install ] || echo "$DB_NAME" >> databases ;;
esac
`,
        )
        fs.chmodSync(file, 0o755)
      }

      function databases() {
        return read(root, 'databases').trim().split('\n')
      }

      function reservations() {
        return fs.readdirSync(path.join(root, '.psychic-worktrees', 'ports'))
      }

      const created = ['app_development', 'wt_feature__app_development', 'wt_feature__app_test']

      it("refuses the names of another clone's unfinished worktree, whose teardown would drop them", () => {
        write(failingDump, '')
        expect(run('feature').stderr).toContain('only partly created')
        fs.rmSync(failingDump)

        const { status, stderr } = runIn(clone, 'feature')
        expect(stderr).toContain(`feature of ${app}`)
        expect(status).toBe(1)
        expect(reservations()).toHaveLength(1)

        expect(run('feature', 'teardown').status).toBe(0)
        expect(runIn(clone, 'feature').status).toBe(0)
        expect(databases()).toEqual(created)
      })

      it('gives the same names to at most one of two clones that create at once', async () => {
        fs.mkdirSync(together)
        const creates = [app, clone].map(async checkout => {
          const script = path.join(checkout, 'scripts', 'agent-worktree.mjs')
          const child = spawn(process.execPath, [script, 'feature'], { env: env(), stdio: 'ignore' })
          const [status] = (await once(child, 'close')) as [number]
          return { checkout, status }
        })
        const failed = (await Promise.all(creates)).filter(({ status }) => status !== 0)
        fs.rmSync(together, { recursive: true })

        expect(reservations()).toHaveLength(2 - failed.length)
        expect(failed).not.toHaveLength(0)
        const before = databases()
        for (const { checkout } of failed) expect(runIn(checkout, 'feature', 'teardown').status).toBe(0)
        expect(databases()).toEqual(before)
      })

      it('says to wait while another create is still working in the directory, which deletes files there', () => {
        const script = path.join(app, 'scripts', 'agent-worktree.mjs')
        write(path.join(root, 'bin', 'pnpm'), `#!/bin/sh\n'${process.execPath}' '${script}' feature || true\n`)
        const { status, stderr } = run('feature')
        expect(stderr).toMatch(/Process \d+ is still creating feature\. Wait for it/)
        expect(status).toBe(0)
      })

      it('finds the databases when ~/.psqlrc changes how psql prints them', () => {
        write(path.join(root, '.psqlrc'), '\\x on\n')
        expect(run('feature').status).toBe(0)
        expect(databases()).toEqual(created)
        expect(run('feature', 'teardown').status).toBe(0)
        expect(databases()).toEqual(['app_development'])
      })

      const homebrewBin = path.join('opt', 'postgresql', 'bin')
      for (const [where, older, newer] of [
        ['on PATH', homebrewBin, 'bin'],
        ['from Homebrew', 'bin', homebrewBin],
      ] as const)
        it(`uses the Postgres tools ${where} when those are the newer ones`, () => {
          for (const tool of ['psql', 'createdb', 'dropdb', 'pg_dump', 'pg_restore'])
            writeStandIn(path.join(root, newer, tool))
          const oldDump = path.join(root, older, 'pg_dump')
          write(oldDump, "#!/bin/sh\n[ \"$1\" = --version ] && echo 'pg_dump (PostgreSQL) 9.6.24'\n")
          fs.chmodSync(oldDump, 0o755)

          expect(run('feature')).toMatchObject({ status: 0 })
          expect(databases()).toEqual(created)
        })

      it('calls the copy incomplete only for errors other than the timeout setting older servers lack', () => {
        const timeout = `pg_restore: error: could not execute query: ERROR:  unrecognized configuration parameter "transaction_timeout"
Command was: SET transaction_timeout = 0;
`
        const other = 'pg_restore: error: could not execute query: ERROR:  type "vector" does not exist\n'
        const create = (name: string, errors: string) => {
          write(path.join(root, 'restore-errors'), errors)
          const { status, stdout, stderr } = run(name)
          expect(stderr).toContain(errors)
          expect(status).toBe(0)
          return stdout.includes('MAY BE INCOMPLETE')
        }
        expect(create('one', `${timeout}pg_restore: warning: errors ignored on restore: 1\n`)).toBe(false)
        expect(create('two', `${timeout}${other}pg_restore: warning: errors ignored on restore: 2\n`)).toBe(true)
      })

      it('copies from another worktree only the env files the main checkout lacks', () => {
        write(path.join(app, 'api', '.env.local'), 'LOCAL=old\n')
        expect(run('other').status).toBe(0)
        const other = path.join(root, 'app-other')
        write(path.join(other, 'api', '.env.development'), 'ONLY=other\n')
        fs.appendFileSync(path.join(app, 'api', '.env'), 'ADDED=later\n')
        write(path.join(app, 'api', '.env.local'), 'LOCAL=new\n')
        fs.rmSync(path.join(app, 'api', '.env.test'))

        expect(run('feature').status).toBe(0)
        expect(read(worktree, 'api', '.env')).toContain('ADDED=later')
        expect(read(worktree, 'api', '.env.local')).toEqual('LOCAL=new\n')
        expect(read(worktree, 'api', '.env.test')).toContain("DB_NAME='wt_feature__app_test'")
        expect(read(worktree, 'api', '.env.development')).toEqual('ONLY=other\n')
      })

      // Bun loads .env from the current directory. The preload stands in for a terminal, without which
      // create opens no shell.
      it.skipIf(!bunAvailable())('keeps api/.env out of psy and the shell in a Bun app', async () => {
        const script = path.join(app, 'scripts', 'agent-worktree.mjs')
        const preload = path.join(root, 'terminal.mjs')
        const shell = path.join(root, 'shell')
        const seen = path.join(root, 'seen')
        const [firstLine] = (await AgentWorktreeBuilder.build({ ...options, runtime: 'bun' })).split('\n')
        write(script, read(script).replace(/^.*/, firstLine))
        commit(app, 'bun')
        write(preload, 'process.stdin.isTTY = true\n')
        write(shell, `#!/bin/sh\necho "shell [$DB_NAME] [$DB_PORT]" >> '${seen}'\n`)
        write(
          path.join(root, 'bin', 'pnpm'),
          `#!/bin/sh\n[ "$1" = install ] || echo "psy [$DB_NAME] [$DB_PORT]" >> '${seen}'\n`,
        )
        for (const file of [script, shell]) fs.chmodSync(file, 0o755)

        const { status } = spawnSync(script, ['feature'], {
          cwd: path.join(app, 'api'),
          env: {
            ...env(),
            NODE_ENV: 'development',
            DB_NAME: 'app_development',
            DB_PORT: undefined,
            AGENT_WORKTREE_NO_EXEC: undefined,
            BUN_OPTIONS: `--preload ${preload}`,
            SHELL: shell,
          },
        })
        expect(read(seen)).toEqual('psy [wt_feature__app_test] []\nshell [] []\n')
        expect(status).toBe(0)
      })

      it("drops the test database's numbered copies, but not a dated copy of the development database", () => {
        expect(run('feature').status).toBe(0)
        const snapshot = 'wt_feature__app_development_20261223'
        fs.appendFileSync(path.join(root, 'databases'), `${snapshot}\nwt_feature__app_test_2\n`)

        expect(run('feature', 'teardown').status).toBe(0)
        expect(databases()).toEqual(['app_development', snapshot])
      })

      it('keeps the databases when git refuses to remove the worktree, as it does for a submodule', () => {
        const library = path.join(root, 'library')
        git(root, 'init', '--quiet', library)
        commit(library, 'init')
        const submodule = ['-c', 'protocol.file.allow=always', 'submodule', '--quiet']
        git(app, ...submodule, 'add', library, 'library')
        commit(app, 'submodule')
        expect(run('feature').status).toBe(0)
        git(worktree, ...submodule, 'update', '--init')

        const { status, stderr } = run('feature', 'teardown')
        expect(databases()).toEqual(created)
        expect(status).toBe(1)
        expect(stderr).toContain('feature teardown --discard')
        expect(fs.existsSync(worktree)).toBe(true)
        expect(reservations()).toHaveLength(1)

        expect(run('feature', 'teardown', '--discard').status).toBe(0)
        expect(databases()).toEqual(['app_development'])
        expect(fs.existsSync(worktree)).toBe(false)
      })

      it('drops the databases when run again after Postgres refused to', () => {
        expect(run('feature').status).toBe(0)
        write(failingDrop, '')
        const { status, stderr } = run('feature', 'teardown')
        expect(status).toBe(1)
        expect(stderr).toContain(`cd ${app} && `)
        expect(fs.existsSync(worktree)).toBe(false)
        expect(databases()).toEqual(created)
        fs.rmSync(failingDrop)

        expect(run('feature', 'teardown').status).toBe(0)
        expect(databases()).toEqual(['app_development'])
        expect(reservations()).toHaveLength(0)
        expect(git(app, 'branch', '--list', 'agent/feature')).toEqual('')
      })
    })
  })
})
