#!/usr/bin/env {{RUNTIME}}
// Gives a feature its own git worktree, databases and feature-spec ports, so several
// agents or people can work on this app at once.
//
//   {{SCRIPT}} <name>            create it and open a shell there
//   {{SCRIPT}} <name> teardown   save its new env vars in the main checkout, then remove it
//
// Teardown stops when that would lose uncommitted files or commits that are not merged or pushed.
// Add --discard to delete those too.
//
// Set AGENT_WORKTREE_NO_EXEC=1 to create one without opening a shell.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { connect } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseEnv } from 'node:util'

const API = '{{API}}'
const FRONT_ENDS = ['client', 'admin', 'internal']
const [PM, ...RUN] = '{{PM}}'.split(' ')
const DEV_ENV = join(API, '.env')
const TEST_ENV = join(API, '.env.test')

// ---- Yours to change ----

// What a new worktree's things are called. Create records the answers and teardown reads them
// back, so a change here does not affect worktrees that already exist.
function naming(name) {
  return {
    directory: join(dirname(main), `${basename(main)}-${name}`),
    branch: `agent/${name}`,
    database: source => databaseName(name, source),
  }
}

// Env values that differ in each worktree, by file. Each worktree has the ten ports from "port" on.
function worktreeEnv(port) {
  const hosts = FRONT_ENDS.map((_, i) => `http://localhost:${port + 2 + i}`)
  return {
    [TEST_ENV]: {
      DEV_SERVER_PORT: port,{{WS_PORT}}
      CORS_HOSTS: JSON.stringify(hosts),
      ...Object.fromEntries(FRONT_ENDS.map((app, i) => [`${app.toUpperCase()}_APP_HOST`, hosts[i]])),
    },
  }
}

// Steps only this project needs. run(command, args, { cwd }) stops on failure.
function afterCreate(directory) {}
function beforeTeardown(directory) {}

// ---- Create ----

async function create() {
  const { directory, branch } = naming(name)
  const exists = fs.existsSync(directory)
  const earlier = records().find(isOurs)
  refuseUnfinished(earlier) // create ends by discarding every uncommitted change there
  if (exists) throw new Error(describeExisting(directory))
  if (earlier) throw new Error(`${name} was not torn down. First run: ${again} teardown`)

  const testSource = testEnvSource()
  const databases = planDatabases(testSource)
  const { path, ...record } = await reserve({ main, name, directory, branch, databases })
  const { env } = record
  try {
    refuseSharedNames(path, databases)
    git('worktree', 'prune')
    run('git', ['worktree', 'add', ...(tipOf(branch) ? [directory, branch] : ['-b', branch, directory])])
  } catch (error) {
    fs.rmSync(path)
    throw error
  }

  try {
    // An exported variable beats the env files, here and in the shell opened below.
    for (const key of Object.values(env).flatMap(Object.keys)) delete process.env[key]
    copyEnvFiles(testSource, directory, env)
    const complete = copyDevelopmentDatabases(databases)

    for (const app of [API, ...FRONT_ENDS])
      if (fs.existsSync(join(directory, app, 'package.json')))
        run(PM, ['install'], { cwd: join(directory, app) })
    run(PM, [...RUN, 'psy', 'db:reset'], {
      cwd: join(directory, API),
      env: { ...env[TEST_ENV], NODE_ENV: 'test' },
    })
    discardGenerated(directory)
    afterCreate(directory)
    fs.writeFileSync(`${path}-finished`, JSON.stringify({ ...record, creator: undefined }, null, 2))
    fs.renameSync(`${path}-finished`, path)

    console.log(`\nReady: ${directory} on ${branch}`)
    for (const [file, values] of Object.entries(env))
      for (const [key, value] of Object.entries(values)) console.log(`  ${file}  ${key}=${value}`)
    if (!complete) console.log('THE DEVELOPMENT DATABASE MAY BE INCOMPLETE: see the pg_restore errors above.')
    console.log(`Feature specs: cd ${join(directory, API)} && {{PM}} fspec\nTear down: ${again} teardown`)
  } catch (error) {
    discardGenerated(directory)
    throw new Error(`${error.message}\n\n${name} is only partly created. To remove it: ${again} teardown`)
  }

  // Without env, Bun would give the shell the variables deleted above.
  if (process.stdin.isTTY && !process.env.AGENT_WORKTREE_NO_EXEC)
    spawnSync(process.env.SHELL || '/bin/sh', { cwd: directory, stdio: 'inherit', env: process.env })
}

// db:reset and install write to files git sees; teardown would take those for your work.
function discardGenerated(directory) {
  tryRun('git', ['-C', directory, 'restore', '.'])
  tryRun('git', ['-C', directory, 'clean', '-fdq'])
}

function describeExisting(directory) {
  const listed = worktreeAt(directory)
  if (!listed) return `${directory} already exists and is not a worktree of ${main}`
  const behind = git('-C', directory, 'rev-list', '--count', `HEAD..${git('rev-parse', 'HEAD')}`)
  return `${directory} already exists, on ${listed.branch ?? 'no branch'}, ${behind} commit(s) behind ${main}.\n  To use it as it is: cd ${directory}\n  To start over: ${again} teardown && ${again}`
}

// The main checkout, or the first worktree with a test env file when it has lost its own.
function testEnvSource() {
  const names = (path, file) => Object.keys(readEnv(join(path, file))).some(key => key.endsWith('DB_NAME'))
  if (!names(main, DEV_ENV))
    throw new Error(`${join(main, DEV_ENV)} is missing or has no DB_NAME, the development database to copy.`)
  const source = worktrees().find(({ path }) => names(path, TEST_ENV))
  if (!source)
    throw new Error(`${join(main, TEST_ENV)} is missing or has no DB_NAME, and no worktree has a copy.`)
  return source.path
}

// Files the main checkout has come from it, so that none is out of date. The rest come from testSource.
function copyEnvFiles(testSource, directory, env) {
  const sources = {}
  for (const checkout of [testSource, main]) for (const file of envFiles(checkout)) sources[file] = checkout
  sources[TEST_ENV] = testSource // main's may be there without a DB_NAME
  for (const [file, source] of Object.entries(sources)) {
    fs.mkdirSync(dirname(join(directory, file)), { recursive: true })
    fs.copyFileSync(join(source, file), join(directory, file))
  }
  for (const [file, values] of Object.entries(env)) setEnv(join(directory, file), values)
}

// pg_dump works while the main checkout's server is connected; CREATE DATABASE ... TEMPLATE does not.
function copyDevelopmentDatabases(databases) {
  let complete = true
  for (const { file, from, name, ...server } of unique(databases.filter(({ file }) => file === DEV_ENV))) {
    const directory = fs.mkdtempSync(join(tmpdir(), 'worktree-'))
    const dump = join(directory, 'dump')
    try {
      postgres(file, server, 'pg_dump', ['-Fc', '-f', dump, from])
      postgres(file, server, 'createdb', ['-T', 'template0', name])
      try {
        // Without stdio, its errors are still printed, and the catch below gets them too.
        postgres(file, server, 'pg_restore', ['--no-owner', '-d', name, dump], { stdio: undefined })
      } catch ({ stderr }) {
        // pg_dump 17 and newer set a timeout that older servers do not have. That alone loses nothing.
        if (!/"transaction_timeout"[^]*errors ignored on restore: 1\n/.test(stderr)) complete = false
      }
    } finally {
      fs.rmSync(directory, { recursive: true })
    }
  }
  return complete
}

// ---- Teardown ----

async function teardown() {
  const record = records().find(isOurs)
  const { directory, branch } = record ?? naming(name)
  const exists = fs.existsSync(directory)
  const listed = worktreeAt(directory)
  const elsewhere = worktrees().find(other => other.branch === branch && other.path !== directory)
  refuseUnfinished(record)
  if (exists && !listed)
    throw new Error(`${directory} is not a worktree of ${main}. If you do not need it, delete it yourself.`)
  if (listed?.locked)
    throw new Error(`${directory} is locked. To unlock it: git -C ${main} worktree unlock ${directory}`)
  if (elsewhere)
    throw new Error(
      `${branch} is checked out in ${elsewhere.path}. Switch that to another branch, or if it is this worktree, move it back: git worktree move ${elsewhere.path} ${directory}`,
    )
  const unrecorded = [DEV_ENV, TEST_ENV].map(file => ({ file, key: 'DB_NAME' }))
  const managed = record?.env ?? managedEnv(0, unrecorded)
  const databases = () => existing(record?.databases ?? [])
  databases() // stops here if Postgres cannot be reached

  checkNothingIsLost(directory, branch)
  if (exists) beforeTeardown(directory)
  const tip = checkNothingIsLost(directory, branch)
  if (exists) {
    const claim = await claimEnvFiles()
    try {
      saveEnv(directory, managed)
    } finally {
      fs.rmSync(claim, { force: true })
    }
    removeDirectory(directory) // before the databases, because git can still refuse
  }
  for (const database of databases()) drop(database)
  git('worktree', 'prune')
  if (tip) deleteBranch(branch, tip)
  if (record) fs.rmSync(record.path, { force: true })

  console.log(listed || record ? `Removed ${name}.` : `There is no worktree ${name}.`)
  if (listed?.branch && listed.branch !== branch)
    console.log(`Kept ${listed.branch}, which it had checked out.`)
  if (startedIn === directory || startedIn.startsWith(`${directory}/`))
    console.log(`This shell's directory is gone: cd ${main}`)
}

// Returns the branch's latest commit.
function checkNothingIsLost(directory, branch) {
  const tip = tipOf(branch)
  if (discard) return tip
  const lost = []
  if (fs.existsSync(directory)) {
    const files = git('-C', directory, 'status', '--porcelain', '--untracked-files=normal')
    if (files) lost.push(`Uncommitted files in ${directory}:\n${files}`)
    if (!worktreeAt(directory)?.branch)
      lost.push(`${directory} is not on a branch. To put it on one: git -C ${directory} switch -c <branch>`)
  }
  if (tip && !otherBranchWith(tip, branch) && !isMergedOrPushed(tip, branch)) {
    const trunk = mainline()
    const known = trunk ? [trunk] : [`--exclude=${branch}`, '--branches']
    const commits = git('log', '--oneline', tip, '--not', ...known)
    lost.push(`Commits on ${branch} that do not look merged or pushed:\n${commits}`)
  }
  if (lost.length)
    throw new Error(
      `${lost.join('\n\n')}\n\nNothing was removed. To delete this work with the worktree: ${again} teardown --discard`,
    )
  return tip
}

// Another local branch that has the commit, as "<ref> <its latest commit>".
function otherBranchWith(tip, branch) {
  return lines(
    git('for-each-ref', '--contains', tip, '--format=%(refname) %(objectname)', 'refs/heads'),
  ).find(line => !line.startsWith(`refs/heads/${branch} `))
}

let mergedOrPushed // the commit last found to be, because looking is slow
function isMergedOrPushed(tip, branch) {
  if (tip === mergedOrPushed) return true
  console.log(`Checking whether ${branch} was merged or pushed`)
  const found =
    lines(git('remote')).some(remote => isPushed(tip, remote)) ||
    isOnMainline(tip) ||
    isMergedOnGitHub(tip, branch)
  if (found) mergedOrPushed = tip
  return found
}

// Compared with the remote itself, because git keeps its copy of a branch deleted there.
function isPushed(tip, remote) {
  tryRun('git', ['fetch', '--quiet', remote])
  const live = tryRun('git', ['ls-remote', '--heads', remote]) ?? ''
  const copies = git('for-each-ref', '--contains', tip, '--format=%(objectname)', `refs/remotes/${remote}`)
  return [tip, ...lines(copies)].some(commit => live.includes(`${commit}\t`))
}

// A squash or rebase merge leaves no trace of the branch, so look for a commit that is exactly what
// merging the branch at that point would have made.
function isOnMainline(tip) {
  const trunk = mainline()
  if (!trunk) return false
  const base = tryRun('git', ['merge-base', trunk, tip])
  if (!base || base === tip) return base === tip
  const range = ['--min-parents=1', '--max-parents=1', `${base}..${trunk}`]
  const commits = lines(git('log', '--format=%T %P', ...range)).map(line => line.split(' '))
  const input = commits.map(([, parent]) => `${parent} ${tip}\n`).join('')
  const output = tryRun('git', ['merge-tree', '--stdin', '--no-messages'], { input }) ?? ''
  const merges = [...output.matchAll(/(?<=^|\0)([01])\0([0-9a-f]+)\0/g)] // 1 is a merge without conflicts
  return merges.some(([, clean, merged], i) => {
    const [tree, parent] = commits[i]
    return clean === '1' && merged === tree && git('rev-parse', `${parent}^{tree}`) !== tree
  })
}

// Without a remote, the branch the main checkout is on. On none, its commits may be nowhere else.
function mainline() {
  return (
    tryRun('git', ['rev-parse', '--verify', 'origin/HEAD']) ?? tryRun('git', ['symbolic-ref', '-q', 'HEAD'])
  )
}

function isMergedOnGitHub(tip, branch) {
  const gh = (...args) => JSON.parse(tryRun('gh', args))
  try {
    const { defaultBranchRef } = gh('repo', 'view', '--json', 'defaultBranchRef')
    const merged = ['--state', 'merged', '--head', branch, '--base', defaultBranchRef.name]
    return gh('pr', 'list', ...merged, '--json', 'headRefOid,commits').some(
      ({ headRefOid, commits }) => headRefOid === tip || commits.some(({ oid }) => oid === tip),
    )
  } catch {
    return false // no gh, not signed in, offline or not on GitHub
  }
}

// Adds what is new in the worktree's env files to the main checkout, then to the other worktrees.
// Main keeps its own value of a key that differs and gets the worktree's as a comment. Files are only
// ever appended to, by one teardown at a time.
function saveEnv(directory, managed) {
  for (const file of envFiles(directory)) {
    const entries = envEntries(readText(join(directory, file))).filter(
      ({ key }) => !(key in (managed[file] ?? {})),
    )
    const path = join(main, file)
    const text = `${readText(path)}\n`
    // Compared as written, because parseEnv cuts some values short that dotenv reads in full.
    const current = Object.fromEntries(envEntries(text).map(({ key, source }) => [key, source]))
    const added = []
    for (const { key, source } of entries) {
      const comment = source.replace(/^/gm, '# ')
      if (!(key in current)) {
        added.push(source)
        console.log(`Added ${key} to ${path}`)
      } else if (current[key] !== source && !text.includes(`${comment}\n`)) {
        added.push(comment)
        console.log(`${path} has another ${key}; added this worktree's as a comment`)
      }
    }
    if (added.length) fs.mkdirSync(dirname(path), { recursive: true })
    append(path, added)

    // Listed only now: a worktree created since then copied the main checkout's new files.
    const keys = entries.map(({ key }) => key)
    const saved = envEntries(readText(path)).filter(({ key }) => keys.includes(key))
    for (const other of worktrees()) {
      if (other.path === main || other.path === directory) continue
      const has = readEnv(join(other.path, file))
      append(
        join(other.path, file),
        saved.filter(({ key }) => !(key in has)).map(({ source }) => source),
      )
    }
  }
}

// One teardown of this repository at a time, or two could both add a key as new. A killed one leaves
// its claim, which stays: later ones take the next number, so nobody removes a claim that is not theirs.
async function claimEnvFiles() {
  const claims = join(main, '.git', 'agent-worktree-env')
  const draft = `${claims}-draft-${process.pid}`
  try {
    let n = 0
    while (true) {
      const path = `${claims}-${n}`
      fs.writeFileSync(draft, String(process.pid))
      try {
        fs.linkSync(draft, path)
        return path
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
      if (isAbandoned(path)) n++
      else await sleep(50)
    }
  } finally {
    fs.rmSync(draft, { force: true })
  }
}

// Saving takes well under a minute, so an older claim's process id now belongs to another program.
function isAbandoned(claim) {
  const written = fs.statSync(claim, { throwIfNoEntry: false })?.mtimeMs
  return written < Date.now() - 60_000 || !isRunning(Number(readText(claim)))
}

function append(path, lines) {
  if (!lines.length) return
  try {
    fs.appendFileSync(path, `\n\n# From worktree ${name}\n${lines.join('\n')}\n`)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error // the other worktree has no such folder, or is being removed
  }
}

// --force closes connections, but fails for a role that is not a superuser while autovacuum is in the
// database. Without --force, Postgres stops autovacuum itself.
function drop({ file, name, ...server }) {
  let failure
  for (const options of [['--force'], [], ['--force']]) {
    try {
      return postgres(file, server, 'dropdb', ['--if-exists', ...options, name], { stdio: 'pipe' })
    } catch (error) {
      failure = error
    }
  }
  throw new Error(
    `${failure.stderr || failure.message}\nNot every database was removed. To finish: cd ${main} && ${again} ${action}`,
  )
}

function removeDirectory(directory) {
  try {
    run('git', ['worktree', 'remove', ...(discard ? ['--force'] : []), directory])
  } catch (error) {
    if (worktreeAt(directory))
      throw new Error(
        `${error.message}\nIts files and databases are still there. Fix what git reports above, or if nothing in it, submodules included, is worth keeping: ${again} teardown --discard`,
      )
    // git had accepted the removal, but something was still writing there, such as a dev server.
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5 })
  }
}

// Another teardown may be deleting the branch that keeps these commits. Git makes both changes to refs
// as one, so this branch goes only while the other one is still there.
function deleteBranch(branch, tip) {
  const other = !discard && otherBranchWith(tip, branch)
  const safe = discard || other || isMergedOrPushed(tip, branch)
  const checkedOut = worktrees().some(worktree => worktree.branch === branch)
  const input = `delete refs/heads/${branch} ${tip}\n${other ? `verify ${other}\n` : ''}`
  if (!safe || checkedOut || tryRun('git', ['update-ref', '--stdin'], { input }) === undefined)
    return console.log(
      `Kept ${branch}, because branches changed during teardown. To check it again: ${again} teardown`,
    )
  tryRun('git', ['config', '--remove-section', `branch.${branch}`])
  console.log(`Deleted ${branch} (was ${tip.slice(0, 10)}).`)
}

// ---- Reservations ----

// One file per block of ten ports, shared by every app that uses this home directory. It holds the
// ports until teardown, whether or not anything is running, and is the only record of the worktree's
// databases.
async function reserve(record) {
  const draft = join(reservations, `draft-${process.pid}`)
  try {
    for (let port = 20000; port < 30000; port += 10) {
      const reserved = { ...record, creator: process.pid, env: managedEnv(port, record.databases) }
      fs.writeFileSync(draft, JSON.stringify(reserved, null, 2))
      const path = join(reservations, String(port))
      try {
        fs.linkSync(draft, path) // fails if the file exists, so two creates cannot get one block
      } catch (error) {
        if (error.code === 'EEXIST') continue
        throw error
      }
      const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => inUse(port + i)))
      if (!answers.includes(true)) return { ...reserved, path }
      fs.rmSync(path)
    }
  } finally {
    fs.rmSync(draft, { force: true })
  }
  throw new Error(`No free ports. Delete the files in ${reservations} whose worktree is gone.`)
}

// Two clones of one app give a worktree's databases the same names, and either teardown would drop
// them. Called once this worktree's own are reserved, so of two creates at once, at least one
// sees the other. Hosts are not compared, because localhost and 127.0.0.1 are one server.
function refuseSharedNames(path, databases) {
  const isShared = ({ name, port }) => databases.some(own => own.name === name && own.port === port)
  const other = records().find(record => record.path !== path && record.databases.some(isShared))
  if (other)
    throw new Error(
      `${other.name} of ${other.main} has the same database names. Choose another name, or tear that one down first.`,
    )
}

// The values create writes to the worktree's env files, which teardown leaves out when it saves them.
function managedEnv(port, databases) {
  const env = { [DEV_ENV]: {}, ...worktreeEnv(port) }
  for (const { file, key, name } of databases) env[file] = { ...env[file], [key]: name }
  return env
}

function records() {
  return fs
    .readdirSync(reservations)
    .filter(file => /^\d+$/.test(file))
    .flatMap(file => {
      const path = join(reservations, file)
      const text = readText(path)
      return text ? { ...JSON.parse(text), path } : [] // removed by another teardown since the listing
    })
}

function refuseUnfinished(record) {
  if (record?.creator && isRunning(record.creator))
    throw new Error(
      `Process ${record.creator} is still creating ${name}. Wait for it, or if that is another program, remove "creator" from ${record.path}`,
    )
}

function isOurs(record) {
  return record.main === main && record.name === name
}

function isRunning(pid) {
  try {
    return process.kill(pid, 0) // sends nothing, only finds the process
  } catch {
    return false
  }
}

function inUse(port) {
  return new Promise(resolve => {
    const socket = connect(port, 'localhost', () => {
      socket.destroy()
      resolve(true)
    }).on('error', () => resolve(false))
  })
}

// ---- Databases ----

// At most 59 characters: Postgres cuts names at 63, and Dream adds _2 and up for parallel specs.
// A name that had to be shortened or changed gets a hash, so no two worktrees share one.
function databaseName(name, source) {
  const plain = `wt_${name.replaceAll('-', '_')}__${source}`
  if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && Buffer.byteLength(plain) <= 59) return plain
  const hash = createHash('sha256').update(`${name}/${source}`).digest('hex').slice(0, 8)
  const words = plain.toLowerCase().replace(/[^a-z0-9]+/g, '_')
  return `${words.slice(0, 50)}_${hash}`
}

// Every *DB_NAME in the env files with the name its copy gets, checked before anything is created.
function planDatabases(testSource) {
  const made = records().flatMap(record => record.databases)
  const databases = [
    [DEV_ENV, main],
    [TEST_ENV, testSource],
  ].flatMap(([file, checkout]) => {
    const env = readEnv(join(checkout, file))
    const { DB_HOST: host, DB_PORT: port } = { ...env, ...process.env }
    return Object.keys(env)
      .filter(key => key.endsWith('DB_NAME'))
      .map(key => {
        // An env file taken from another worktree names that worktree's database.
        const from = made.find(({ name }) => name === env[key])?.from ?? env[key]
        return { file, key, from, name: naming(name).database(from), host, port }
      })
  })

  const long = databases.find(({ name }) => Buffer.byteLength(name) > 59)
  if (long) throw new Error(`Database name over 59 characters: ${long.name}`)
  const taken = existing(databases).map(({ name }) => name)
  if (taken.length)
    throw new Error(`Databases that ${name} did not create have its names: ${taken.join(', ')}`)
  for (const { file, from, ...server } of databases)
    if (file === DEV_ENV && !databasesOn(file, server).includes(from))
      throw new Error(`There is no database ${from} to copy. Create it first, or correct ${join(main, file)}`)
  return databases
}

// Those of the given databases that exist, and the numbered copies Dream made of the test ones.
function existing(databases) {
  const recorded = records().flatMap(record => record.databases.map(({ name }) => name))
  const isCopy = (found, name) =>
    found.startsWith(`${name}_`) && /^\d+$/.test(found.slice(name.length + 1)) && !recorded.includes(found)
  return unique(
    databases.flatMap(({ file, host, port, name }) =>
      databasesOn(file, { host, port })
        .filter(found => found === name || (file === TEST_ENV && isCopy(found, name)))
        .map(found => ({ file, host, port, name: found })),
    ),
  )
}

function unique(databases) {
  const id = ({ host, port, name }) => JSON.stringify([host, port, name])
  return databases.filter((database, i) => databases.findIndex(other => id(other) === id(database)) === i)
}

function databasesOn(file, server) {
  const query = 'select datname from pg_database'
  try {
    return postgres(file, server, 'psql', ['-X', '-d', 'postgres', '-Atc', query], quiet).split('\n')
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Install the Postgres client tools (psql, pg_dump) first.')
    throw new Error(`Cannot use Postgres at ${server.host}:${server.port}. Start it, then run this again.`)
  }
}

function postgres(file, { host, port }, command, args, options) {
  const checkout = { ...readEnv(join(main, DEV_ENV)), ...readEnv(join(main, file)) }
  const { DB_USER, DB_PASSWORD } = { ...checkout, ...process.env }
  return run(command, ['--no-password', ...args], {
    ...options,
    env: { PGHOST: host, PGPORT: port, PGUSER: DB_USER, PGPASSWORD: DB_PASSWORD },
  })
}

// ---- Env files ----

function envFiles(checkout) {
  return git('-C', checkout, 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory')
    .split('\0')
    .filter(file => /(^|\/)\.env(\.[^/]*)?$/.test(file))
}

// Each assignment with its exact text: "export", quotes and values over several lines included.
const assignment =
  /^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*(?:(?:'[^']*'|"(?:\\.|[^"\\])*"|`[^`]*`)[ \t]*(?:#.*)?$|.*)/gm

function envEntries(text) {
  return [...text.matchAll(assignment)].map(([source, key]) => ({
    key,
    source,
    value: parseEnv(source)[key],
  }))
}

function readEnv(path) {
  return Object.fromEntries(envEntries(readText(path)).map(({ key, value }) => [key, value]))
}

function setEnv(path, values) {
  let text = readText(path)
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}='${value}'`
    text = envEntries(text).some(entry => entry.key === key)
      ? text.replace(assignment, (source, found) => (found === key ? line : source))
      : `${text.trimEnd()}\n${line}\n`
  }
  fs.writeFileSync(path, text)
}

function readText(path) {
  try {
    return fs.readFileSync(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
}

// ---- Running things ----

function run(command, args, { env, ...options } = {}) {
  const defaults = { cwd: main, stdio: 'inherit', encoding: 'utf8', maxBuffer: Infinity }
  return execFileSync(command, args, { ...defaults, ...options, env: { ...process.env, ...env } })
}

function git(...args) {
  return run('git', args, quiet).trimEnd()
}

function tryRun(command, args, options) {
  try {
    return run(command, args, { stdio: 'pipe', ...options }).trimEnd()
  } catch {
    return undefined
  }
}

function lines(text) {
  return text.split('\n').filter(Boolean)
}

function tipOf(branch) {
  return tryRun('git', ['rev-parse', '--verify', `refs/heads/${branch}`])
}

function worktreeAt(directory) {
  return worktrees().find(({ path }) => path === directory)
}

function worktrees() {
  return git('worktree', 'list', '--porcelain')
    .split('\n\n')
    .map(entry => ({
      path: entry.match(/^worktree (.*)$/m)[1],
      branch: entry.match(/^branch refs\/heads\/(.*)$/m)?.[1],
      locked: /^locked\b/m.test(entry),
    }))
}

const quiet = { stdio: ['ignore', 'pipe', 'inherit'] }
const startedIn = process.cwd()
const reservations = join(homedir(), '.psychic-worktrees', 'ports')
fs.mkdirSync(reservations, { recursive: true })
const commonDirectory = ['rev-parse', '--path-format=absolute', '--git-common-dir']
const main = dirname(
  execFileSync('git', commonDirectory, { cwd: import.meta.dirname, encoding: 'utf8' }).trim(),
)

// Homebrew does not put a versioned Postgres on PATH, and an older pg_dump there would refuse the server.
// So its tools go first, unless those on PATH are as new.
const postgresTools = ['/opt/homebrew/opt', '/usr/local/opt']
  .flatMap(opt =>
    ['postgresql@18', 'postgresql@17', 'postgresql@16', 'postgresql'].map(v => join(opt, v, 'bin')),
  )
  .find(bin => fs.existsSync(join(bin, 'psql')))
const majorVersion = pgDump => Number(tryRun(pgDump, ['--version'])?.match(/\d+/)?.[0] ?? 0)
if (postgresTools && majorVersion(join(postgresTools, 'pg_dump')) > majorVersion('pg_dump'))
  process.env.PATH = `${postgresTools}:${process.env.PATH}`

const [name = '', ...rest] = process.argv.slice(2)
const action = rest.join(' ')
const discard = action === 'teardown --discard'
if (!/^[a-z0-9][\w.-]*$/i.test(name) || !['', 'teardown', 'teardown --discard'].includes(action)) {
  console.error('Usage: {{SCRIPT}} <name> [teardown [--discard]]')
  process.exit(1)
}
const again = `${join(main, 'scripts', basename(process.argv[1]))} ${name}`

try {
  if (action) await teardown()
  else await create()
} catch (error) {
  console.error(`\n${error.message}`)
  process.exit(1)
}
