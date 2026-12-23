import { execFileSync, spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import CiWorkflowBuilder from '../../../src/file-builders/CiWorkflowBuilder.js'
import { NewPsychicAppCliOptions } from '../../../src/helpers/newPsychicApp.js'

const baseOptions: NewPsychicAppCliOptions = {
  packageManager: 'pnpm',
  workers: false,
  websockets: false,
  claudePsychicSkill: false,
  agentsPsychicSkill: false,
  client: 'none',
  adminClient: 'none',
  internalClient: 'none',
  primaryKeyType: 'bigint',
}

const temporaryDirectories: string[] = []

afterEach(() => {
  temporaryDirectories.splice(0).forEach(directory => {
    fs.rmSync(directory, { recursive: true, force: true })
  })
})

function newCleanGitRepository(): string {
  const repository = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-cleanliness-gate-'))
  temporaryDirectories.push(repository)

  execFileSync('git', ['init', '--quiet'], { cwd: repository })
  fs.writeFileSync(path.join(repository, 'generated.ts'), 'export const generated = true\n')
  execFileSync('git', ['add', 'generated.ts'], { cwd: repository })
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Create Psychic Specs',
      '-c',
      'user.email=create-psychic-specs@example.com',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '--quiet',
      '-m',
      'initial',
    ],
    { cwd: repository },
  )

  return repository
}

function generatedCleanlinessShell(yml: string): string {
  const match = yml.match(/ {6}- name: verify generated files are committed\n {8}run: \|\n((?: {10}.*\n)+)/)
  if (!match) throw new Error('Generated workflow is missing the cleanliness shell block')

  return match[1].replace(/^ {10}/gm, '').trimEnd()
}

function runCleanlinessShell(shell: string, repository: string, env: NodeJS.ProcessEnv = process.env) {
  return spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', shell], {
    cwd: repository,
    env,
  })
}

describe('CiWorkflowBuilder', () => {
  describe('.build', () => {
    context('security hardening (pnpm, api-only)', () => {
      const yml = CiWorkflowBuilder.build('howyadoin', baseOptions)

      it('locks the workflow token to least privilege', () => {
        expect(yml).toContain('permissions:\n  contents: read')
      })

      it('pins every action to an immutable commit SHA, never a bare tag', () => {
        expect(yml).toContain('actions/checkout@df4cb1c069e1874edd31b4311f1884172cec0e10')
        expect(yml).toContain('actions/setup-node@48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e')
        expect(yml).toContain('actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a')
        // No `uses:` line may reference a mutable @vN tag (SHA pins only; version
        // numbers appear only in trailing comments).
        const usesTags = yml.match(/uses: [^\n]*@v\d+(\.\d+)*(\s|$)/g)
        expect(usesTags).toBeNull()
      })

      it('installs with a frozen lockfile', () => {
        expect(yml).toContain('pnpm install --frozen-lockfile')
      })

      it('runs CI on Node 26 first and keeps a Node 24 compatibility lane', () => {
        expect(yml).toContain('node-version: ["26", "24"]')
        expect(yml).toContain('node-version: "${{ matrix.node-version }}"')
      })

      it('gives every job that uses matrix.node-version a strategy/matrix header', () => {
        const checks = yml.split('\n  checks:\n')[1]!
        expect(checks).toContain(
          '    runs-on: ubuntu-latest\n    strategy:\n      fail-fast: false\n      matrix:\n        node-version: ["26", "24"]\n',
        )
      })

      it('defaults to a single safe shard (a fresh app has too few spec files to split)', () => {
        expect(yml).toContain('shard: ["1/1"]')
      })

      it('runs uspec, fspec, and the sequential checks job', () => {
        expect(yml).toContain('pnpm uspec --shard=${{ matrix.shard }}')
        expect(yml).toContain('pnpm fspec --shard=${{ matrix.shard }}')
        expect(yml).toContain('pnpm build:spec')
        expect(yml).toContain('pnpm lint')
        expect(yml).toContain('pnpm psy diff:openapi')
        expect(yml).toContain('pnpm psy check:controller-hierarchy')
      })

      it('installs the puppeteer browser with the selected package manager', () => {
        expect(yml).toContain('pnpm puppeteer browsers install firefox')
      })

      it('gives diff:openapi git history + oasdiff', () => {
        expect(yml).toContain('fetch-depth: 0')
        expect(yml).toContain('oasdiff')
        expect(yml).toContain('actions/setup-go@')
      })

      it('does not commit production secrets — only throwaway test keys', () => {
        expect(yml).toContain('APP_ENCRYPTION_KEY:')
        expect(yml).toContain('TEST-ONLY')
      })
    })

    context('feature-spec failure screenshots', () => {
      const yml = CiWorkflowBuilder.build('howyadoin', baseOptions)

      it('names the artifact with strategy.job-index — shard labels like "1/1" contain "/", which is invalid in artifact names', () => {
        expect(yml).toContain('name: feature-spec-screenshots-${{ strategy.job-index }}')
      })

      it('uploads /tmp/screenshots only on failure, tolerating an empty run (a failure before the browser launches produces no screenshots)', () => {
        expect(yml).toContain('path: /tmp/screenshots')
        expect(yml).toContain('if: ${{ failure() }}')
        expect(yml).toContain('if-no-files-found: ignore')
      })
    })

    context('front-end hosts for feature specs', () => {
      const yml = CiWorkflowBuilder.build('howyadoin', { ...baseOptions, client: 'react' })

      it('sets the host of each front end, and allows the same hosts through CORS', () => {
        expect(yml).toContain(`      CLIENT_APP_HOST: http://localhost:3050
      ADMIN_APP_HOST: http://localhost:3051
      INTERNAL_APP_HOST: http://localhost:3052
      CORS_HOSTS: '["http://localhost:3050", "http://localhost:3051", "http://localhost:3052"]'
`)
      })
    })

    context('generated artifact synchronization', () => {
      const yml = CiWorkflowBuilder.build('howyadoin', baseOptions)
      const checksJob = yml.slice(yml.indexOf('\n  checks:'))
      const cleanlinessShell = generatedCleanlinessShell(yml)

      it('migrates without implicit sync, synchronizes, verifies cleanliness, then runs the existing checks', () => {
        const commandsInOrder = [
          'pnpm psy db:migrate --skip-sync',
          'pnpm psy sync',
          'git status --short',
          'git diff --exit-code',
          'generated_status="$(git status --porcelain)"',
          'test -z "$generated_status"',
          'pnpm build:spec',
          'pnpm lint',
          'pnpm psy diff:openapi',
          'pnpm psy check:controller-hierarchy',
        ]

        commandsInOrder.reduce((previousIndex, command) => {
          const commandIndex = checksJob.indexOf(command)
          expect(commandIndex).toBeGreaterThan(previousIndex)
          return commandIndex
        }, -1)
      })

      it('shows tracked changes as a diff and checks porcelain status separately', () => {
        expect(checksJob).toContain('git status --short')
        expect(checksJob).toContain('git diff --exit-code')
        expect(checksJob).toContain('generated_status="$(git status --porcelain)"')
        expect(checksJob).toContain('test -z "$generated_status"')
      })

      it('passes when synchronization leaves the repository clean', () => {
        const repository = newCleanGitRepository()

        expect(runCleanlinessShell(cleanlinessShell, repository).status).toBe(0)
      })

      it('fails when synchronization modifies a tracked file', () => {
        const repository = newCleanGitRepository()
        fs.appendFileSync(path.join(repository, 'generated.ts'), 'export const changed = true\n')

        expect(runCleanlinessShell(cleanlinessShell, repository).status).not.toBe(0)
      })

      it('fails when synchronization creates an untracked file', () => {
        const repository = newCleanGitRepository()
        fs.writeFileSync(path.join(repository, 'new-generated.ts'), 'export const created = true\n')

        expect(runCleanlinessShell(cleanlinessShell, repository).status).not.toBe(0)
      })

      it('fails closed when the final porcelain status command fails', () => {
        const repository = newCleanGitRepository()
        const shimDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-cleanliness-git-shim-'))
        temporaryDirectories.push(shimDirectory)
        const realGit = process.env.PATH?.split(path.delimiter)
          .map(directory => path.join(directory, 'git'))
          .find(candidate => fs.existsSync(candidate))
        if (!realGit) throw new Error('Could not find git executable')

        const gitShim = path.join(shimDirectory, 'git')
        fs.writeFileSync(
          gitShim,
          `#!/bin/sh\nif [ "$1" = "status" ] && [ "$2" = "--porcelain" ]; then\n  exit 41\nfi\nexec "${realGit}" "$@"\n`,
        )
        fs.chmodSync(gitShim, 0o755)

        const result = runCleanlinessShell(cleanlinessShell, repository, {
          ...process.env,
          PATH: `${shimDirectory}${path.delimiter}${process.env.PATH}`,
        })

        expect(result.status).not.toBe(0)
      })

      it.each([
        ['pnpm', {}, 'pnpm psy sync'],
        ['yarn', { packageManager: 'yarn' as const }, 'yarn psy sync'],
        ['npm', { packageManager: 'npm' as const }, 'npm run psy sync'],
        ['bun', { packageManager: 'bun' as const, runtime: 'bun' as const }, 'bun run psy sync'],
        ['deno', { packageManager: 'deno' as const, runtime: 'deno' as const }, 'deno task psy sync'],
      ])('uses the %s command form', (_name, options, expectedCommand) => {
        expect(CiWorkflowBuilder.build('howyadoin', { ...baseOptions, ...options })).toContain(
          expectedCommand,
        )
      })
    })

    context('api-only vs monorepo working directory', () => {
      it('runs from . when api-only', () => {
        expect(CiWorkflowBuilder.build('howyadoin', baseOptions)).toContain('working-directory: .\n')
      })

      it('runs from ./api and installs each client when a monorepo', () => {
        const yml = CiWorkflowBuilder.build('howyadoin', {
          ...baseOptions,
          client: 'react',
          adminClient: 'react',
          internalClient: 'none',
        })
        expect(yml).toContain('working-directory: ./api')
        expect(yml).toContain('working-directory: ./client')
        expect(yml).toContain('working-directory: ./admin')
        expect(yml).not.toContain('working-directory: ./internal')
      })
    })

    context('services', () => {
      it('provisions postgres only when there are no workers/websockets', () => {
        const yml = CiWorkflowBuilder.build('howyadoin', baseOptions)
        expect(yml).toContain('postgres:')
        expect(yml).not.toContain('redis:')
      })

      it('adds redis when workers or websockets are enabled', () => {
        expect(CiWorkflowBuilder.build('howyadoin', { ...baseOptions, workers: true })).toContain('redis:')
        expect(CiWorkflowBuilder.build('howyadoin', { ...baseOptions, websockets: true })).toContain('redis:')
      })

      it('uses Postgres 18 for uuid7 primary keys, 16 otherwise', () => {
        expect(CiWorkflowBuilder.build('howyadoin', { ...baseOptions, primaryKeyType: 'uuid7' })).toContain(
          'image: postgres:18',
        )
        expect(CiWorkflowBuilder.build('howyadoin', baseOptions)).toContain('image: postgres:16')
      })
    })

    context('npm flag forwarding', () => {
      const yml = CiWorkflowBuilder.build('howyadoin', { ...baseOptions, packageManager: 'npm' })

      it('installs with npm ci', () => {
        expect(yml).toContain('npm ci')
      })

      it('forwards flags to scripts and psy commands via --', () => {
        expect(yml).toContain('npm run uspec -- --shard=${{ matrix.shard }}')
        expect(yml).toContain('npm run psy db:migrate -- --skip-sync')
        expect(yml).toContain('npm run psy diff:openapi')
        expect(yml).toContain('npm run psy check:controller-hierarchy')
      })
    })

    context('yarn', () => {
      it('installs with an immutable lockfile via corepack', () => {
        const yml = CiWorkflowBuilder.build('howyadoin', { ...baseOptions, packageManager: 'yarn' })
        expect(yml).toContain('corepack enable')
        expect(yml).toContain('yarn install --immutable')
        expect(yml).toContain('yarn uspec --shard=${{ matrix.shard }}')
      })
    })

    context('bun', () => {
      const yml = CiWorkflowBuilder.build('howyadoin', {
        ...baseOptions,
        packageManager: 'bun',
        runtime: 'bun',
        workers: true,
      })

      it('provisions bun via setup-bun (SHA-pinned)', () => {
        expect(yml).toContain('oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6')
      })

      it('installs frozen and runs via bun run / bunx', () => {
        expect(yml).toContain('bun install --frozen-lockfile')
        expect(yml).toContain('bun run uspec --shard=${{ matrix.shard }}')
        expect(yml).toContain('bun run psy db:migrate --skip-sync')
        expect(yml).toContain('bunx puppeteer browsers install firefox')
      })
    })

    context('deno', () => {
      const yml = CiWorkflowBuilder.build('howyadoin', {
        ...baseOptions,
        packageManager: 'deno',
        runtime: 'deno',
        workers: true,
      })

      it('provisions deno via setup-deno (SHA-pinned)', () => {
        expect(yml).toContain('denoland/setup-deno@667a34cdef165d8d2b2e98dde39547c9daac7282')
        expect(yml).toContain('deno-version: v2.x')
      })

      it('installs frozen and runs via deno task / deno run -A npm:', () => {
        expect(yml).toContain('deno install --frozen')
        expect(yml).toContain('deno task uspec --shard=${{ matrix.shard }}')
        expect(yml).toContain('deno task psy db:migrate --skip-sync')
        expect(yml).toContain('deno run -A npm:puppeteer browsers install firefox')
      })

      it('still SHA-pins every action (no @vN tags in uses:)', () => {
        const usesTags = yml.match(/uses: [^\n]*@v\d+(\.\d+)*(\s|$)/g)
        expect(usesTags).toBeNull()
      })
    })
  })
})
