#!/usr/bin/env {{RUNTIME}}
// Gives a feature its own git worktree, databases and feature-spec ports, so several
// agents or people can work on this app at once.
//
//   {{SCRIPT}} <name>            create it and open a shell there
//   {{SCRIPT}} <name> teardown   remove it and its databases
//
// Set AGENT_WORKTREE_NO_EXEC=1 to create one without opening a shell.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { connect } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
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
  if (existsSync(directory)) throw new Error(describeExisting(directory))
  if (records().some(isOurs)) throw new Error(`${name} was not torn down. First run: ${again} teardown`)

  const source = envSource()
  const databases = planDatabases(source)
  git('worktree', 'prune')
  const exists = tryGit('rev-parse', '--verify', `refs/heads/${branch}`)
  run('git', ['worktree', 'add', ...(exists ? [directory, branch] : ['-b', branch, directory])])

  try {
    const env = await reserve({ main, name, directory, branch, databases })
    // An exported variable beats the env files, here and in the shell opened below.
    for (const key of Object.values(env).flatMap(Object.keys)) delete process.env[key]
    copyEnvFiles(source, directory, env)
    const complete = copyDevelopmentDatabases(databases)

    for (const app of [API, ...FRONT_ENDS])
      if (existsSync(join(directory, app, 'package.json')))
        run(PM, ['install'], { cwd: join(directory, app) })
    run(PM, [...RUN, 'psy', 'db:reset'], {
      cwd: join(directory, API),
      env: { ...env[TEST_ENV], NODE_ENV: 'test' },
    })
    // db:reset and install write to files git sees; teardown would take those for your work.
    git('-C', directory, 'restore', '.')
    git('-C', directory, 'clean', '-fdq')
    afterCreate(directory)

    console.log(`\nReady: ${directory} on ${branch}`)
    for (const [file, values] of Object.entries(env))
      for (const [key, value] of Object.entries(values)) console.log(`  ${file}  ${key}=${value}`)
    if (!complete) console.log('THE DEVELOPMENT DATABASE MAY BE INCOMPLETE: see the pg_restore errors above.')
    console.log(`Feature specs: cd ${join(directory, API)} && {{PM}} fspec\nTear down: ${again} teardown`)
  } catch (error) {
    throw new Error(`${error.message}\n\n${name} is only partly created. To remove it: ${again} teardown`)
  }

  if (process.stdin.isTTY && !process.env.AGENT_WORKTREE_NO_EXEC)
    spawnSync(process.env.SHELL || '/bin/sh', { cwd: directory, stdio: 'inherit' })
}

function describeExisting(directory) {
  const listed = worktrees().find(({ path }) => path === directory)
  if (!listed) return `${directory} already exists and is not a worktree of ${main}`
  const behind = git('-C', directory, 'rev-list', '--count', `HEAD..${git('rev-parse', 'HEAD')}`)
  return `${directory} already exists, on ${listed.branch ?? 'no branch'}, ${behind} commit(s) behind ${main}.\n  To use it as it is: cd ${directory}\n  To start over: ${again} teardown && ${again}`
}

// The main checkout, or the first worktree with both files when it has lost one.
function envSource() {
  if (!existsSync(join(main, DEV_ENV)))
    throw new Error(`${join(main, DEV_ENV)} is missing. It names the development database to copy.`)
  const complete = path => [DEV_ENV, TEST_ENV].every(file => existsSync(join(path, file)))
  const source = worktrees().find(({ path }) => complete(path))
  if (!source) throw new Error(`${join(main, TEST_ENV)} is missing, and no worktree has a copy.`)
  return source.path
}

function copyEnvFiles(source, directory, env) {
  for (const file of envFiles(source)) {
    mkdirSync(dirname(join(directory, file)), { recursive: true })
    copyFileSync(join(source, file), join(directory, file))
  }
  for (const [file, values] of Object.entries(env)) setEnv(join(directory, file), values)
}

// pg_dump works while the main checkout's server is connected; CREATE DATABASE ... TEMPLATE does not.
function copyDevelopmentDatabases(databases) {
  let complete = true
  for (const { file, from, name, ...server } of unique(databases.filter(({ file }) => file === DEV_ENV))) {
    const directory = mkdtempSync(join(tmpdir(), 'worktree-'))
    const dump = join(directory, 'dump')
    try {
      postgres(file, server, 'pg_dump', ['-Fc', '-f', dump, from])
      postgres(file, server, 'createdb', ['-T', 'template0', name])
      try {
        postgres(file, server, 'pg_restore', ['--no-owner', '-d', name, dump])
      } catch {
        complete = false
      }
    } finally {
      rmSync(directory, { recursive: true })
    }
  }
  return complete
}

// ---- Teardown ----

function teardown() {
  const ours = records().filter(isOurs)
  const { directory, branch } = ours[0] ?? naming(name)
  const listed = worktrees().find(({ path }) => path === directory)
  if (existsSync(directory)) {
    if (!listed) throw new Error(`${directory} is not a worktree of ${main}`)
    if (listed.locked)
      throw new Error(`${directory} is locked. To unlock it: git worktree unlock ${directory}`)
    if (!listed.branch) throw new Error(`${directory} is not on a branch, so its commits could be lost`)
    const unsaved = git('-C', directory, 'status', '--porcelain')
    if (unsaved) throw new Error(`Uncommitted work in ${directory}:\n${unsaved}`)
  }
  const databases = ours.flatMap(record => existing(record.databases))

  if (existsSync(directory)) beforeTeardown(directory)
  for (const { file, name, ...server } of databases) postgres(file, server, 'dropdb', ['--force', name])
  if (existsSync(directory)) run('git', ['worktree', 'remove', directory])
  git('worktree', 'prune')
  for (const { path } of ours) rmSync(path)

  console.log(
    listed || ours.length
      ? `Removed ${name}. Its branch ${branch} is kept.`
      : `There is no worktree ${name}.`,
  )
  if (startedIn === directory || startedIn.startsWith(`${directory}/`))
    console.log(`This shell's directory is gone: cd ${main}`)
}

// ---- Reservations ----

// One file per block of ten ports, shared by every app on this machine. It holds the ports until
// teardown, whether or not anything is running, and is the only record of the worktree's databases.
async function reserve(record) {
  mkdirSync(reservations, { recursive: true })
  const draft = join(reservations, `draft-${process.pid}`)
  try {
    for (let port = 20000; port < 30000; port += 10) {
      const env = { [DEV_ENV]: {}, ...worktreeEnv(port) }
      for (const { file, key, name } of record.databases) env[file] = { ...env[file], [key]: name }
      writeFileSync(draft, JSON.stringify({ ...record, env }, null, 2))
      const path = join(reservations, String(port))
      try {
        linkSync(draft, path) // fails if the file exists, so two creates cannot get one block
      } catch (error) {
        if (error.code === 'EEXIST') continue
        throw error
      }
      const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => inUse(port + i)))
      if (!answers.includes(true)) return env
      rmSync(path)
    }
  } finally {
    rmSync(draft, { force: true })
  }
  throw new Error(`No free ports. Delete the files in ${reservations} whose worktree is gone.`)
}

function records() {
  if (!existsSync(reservations)) return []
  return readdirSync(reservations)
    .filter(file => /^\d+$/.test(file))
    .map(file => ({ path: join(reservations, file), text: readText(join(reservations, file)) }))
    .filter(({ text }) => text) // removed by another teardown since the listing
    .map(({ path, text }) => ({ ...JSON.parse(text), path }))
}

function isOurs(record) {
  return record.main === main && record.name === name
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
function planDatabases(source) {
  const made = records().flatMap(record => record.databases)
  const databases = [
    [DEV_ENV, main],
    [TEST_ENV, source],
  ].flatMap(([file, checkout]) => {
    const env = readEnv(join(checkout, file))
    const keys = Object.keys(env).filter(key => key.endsWith('DB_NAME'))
    if (!keys.length) throw new Error(`No DB_NAME in ${join(checkout, file)}`)
    const { DB_HOST: host, DB_PORT: port } = { ...env, ...process.env }
    return keys.map(key => {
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

// Those of the given databases that exist, and the numbered copies Dream made of them.
function existing(databases) {
  const recorded = records().flatMap(record => record.databases.map(({ name }) => name))
  const isCopy = (found, name) =>
    found.startsWith(`${name}_`) && /^\d+$/.test(found.slice(name.length + 1)) && !recorded.includes(found)
  return unique(databases).flatMap(({ file, host, port, name }) =>
    databasesOn(file, { host, port })
      .filter(found => found === name || isCopy(found, name))
      .map(found => ({ file, host, port, name: found })),
  )
}

function unique(databases) {
  const id = ({ host, port, name }) => JSON.stringify([host, port, name])
  return databases.filter((database, i) => databases.findIndex(other => id(other) === id(database)) === i)
}

function databasesOn(file, server) {
  const query = 'select datname from pg_database'
  try {
    return postgres(file, server, 'psql', ['-d', 'postgres', '-Atc', query], quiet).split('\n')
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
  /^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*(?:(?:'[^']*'|"(?:\\.|[^"\\])*"|`[^`]*`)(?=[ \t]*(?:#.*)?$)|.*)/gm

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
    let found = false
    text = text.replace(assignment, (source, existing) => {
      if (existing !== key) return source
      found = true
      return line
    })
    if (!found) text = `${text.trimEnd()}\n${line}\n`
  }
  writeFileSync(path, text)
}

function readText(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
}

// ---- Running things ----

function run(command, args, { env, ...options } = {}) {
  return execFileSync(command, args, {
    cwd: main,
    stdio: 'inherit',
    encoding: 'utf8',
    ...options,
    env: { ...process.env, ...env },
  })
}

function git(...args) {
  return run('git', args, quiet).trimEnd()
}

function tryGit(...args) {
  try {
    return run('git', args, { stdio: ['ignore', 'pipe', 'ignore'] }).trimEnd()
  } catch {
    return undefined
  }
}

function worktrees() {
  return git('worktree', 'list', '--porcelain')
    .split('\n\n')
    .map(entry => {
      const lines = entry.split('\n')
      const value = label => lines.find(line => line.startsWith(`${label} `))?.slice(label.length + 1)
      return {
        path: value('worktree'),
        branch: value('branch')?.replace('refs/heads/', ''),
        locked: lines.some(line => /^locked\b/.test(line)),
      }
    })
}

const quiet = { stdio: ['ignore', 'pipe', 'inherit'] }
const startedIn = process.cwd()
const reservations = join(homedir(), '.psychic-worktrees', 'ports')
const commonDirectory = ['rev-parse', '--path-format=absolute', '--git-common-dir']
const main = dirname(
  execFileSync('git', commonDirectory, { cwd: import.meta.dirname, encoding: 'utf8' }).trim(),
)

// Homebrew does not put a versioned Postgres on PATH, and an older pg_dump there would refuse the server.
const postgresTools = ['/opt/homebrew/opt', '/usr/local/opt']
  .flatMap(opt =>
    ['postgresql@18', 'postgresql@17', 'postgresql@16', 'postgresql'].map(v => join(opt, v, 'bin')),
  )
  .find(bin => existsSync(join(bin, 'psql')))
if (postgresTools) process.env.PATH = `${postgresTools}:${process.env.PATH}`

const [name, action = 'create'] = process.argv.slice(2)
if (!/^[a-z0-9][\w.-]*$/i.test(name ?? '') || !['create', 'teardown'].includes(action)) {
  console.error('Usage: {{SCRIPT}} <name> [teardown]')
  process.exit(1)
}
const again = `${join(main, 'scripts', basename(process.argv[1]))} ${name}`

try {
  if (action === 'create') await create()
  else teardown()
} catch (error) {
  console.error(`\n${error.message}`)
  process.exit(1)
}
