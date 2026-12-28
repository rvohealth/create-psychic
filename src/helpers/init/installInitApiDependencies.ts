import { InitPsychicAppCliOptions } from '../newPsychicApp.js'
import addCmdForPackageManager from '../packageManager/addCmdForPackageManager.js'
import sspawn from '../sspawn.js'
import { NEXT_COMPATIBLE_TYPESCRIPT_RANGE } from '../ensureNextCompatibleTypescript.js'

export default async function installInitApiDependencies(options: InitPsychicAppCliOptions) {
  const baseDevDeps = [
    '@eslint/js',
    '@rvoh/dream-spec-helpers',
    // Vitest 5 declares an optional peer @types/node ^22 || >=24, and npm fails the install
    // when the app keeps an older range (create-next-app writes ^20), since naming a package
    // with no range keeps the app's existing range. The range is the one the template installs.
    '@types/node@^26.6.3',
    '@types/pg',
    '@types/supertest',
    '@typescript-eslint/eslint-plugin',
    '@typescript-eslint/parser',
    'cross-env',
    'eslint',
    'luxon-jest-matchers',
    'prettier',
    'supertest',
    'tsx',
    'tsx',
    'typescript-eslint',
    // Vitest 5 made vite a peer dependency, and yarn does not install peers
    'vite@^8.3.0',
    'vitest@^5.1.2',
  ]
  const psychicDevDeps = [
    '@pollyjs/adapter-fetch',
    '@pollyjs/adapter-node-http',
    '@pollyjs/core',
    '@pollyjs/persister-fs',
    '@rvoh/psychic-spec-helpers',
    '@types/koa__cors',
    '@types/koa__router',
    '@types/koa-conditional-get',
    '@types/koa-passport',
    '@types/koa',
    'nodemon',
    'puppeteer',
  ]
  const devDepsArr = options.dreamOnly ? baseDevDeps : [...baseDevDeps, ...psychicDevDeps]
  const devDeps = devDepsArr.join(' ')

  const typescriptDependency =
    options.template === 'nextjs' ? `typescript@${NEXT_COMPATIBLE_TYPESCRIPT_RANGE}` : 'typescript'
  const baseDeps = [
    '@rvoh/dream',

    // need to hold commander to 14.0.3 until dream bumps up, since
    // this will otherwise cause type errors at build
    'commander@14.0.3',

    'dotenv',
    'kysely',
    'pg',
    'pluralize-esm',
    typescriptDependency,
  ]
  const psychicDeps = [
    '@koa/bodyparser',
    '@koa/cors',
    '@koa/etag',
    '@koa/router',
    '@rvoh/psychic',
    'koa',
    'koa-conditional-get',
    'openapi-typescript',
    'winston',
  ]
  const depsArr = options.dreamOnly ? baseDeps : [...baseDeps, ...psychicDeps]

  if (options.workers || options.websockets) depsArr.push('ioredis')

  // the copied workers initializer sets `requireBackgroundableDecorator`, which throws at boot before 2.12.0
  if (options.workers) depsArr.push('@rvoh/psychic-workers@^2.12.0', 'bullmq')
  if (options.websockets)
    depsArr.push(
      '@rvoh/psychic-websockets',
      '@socket.io/redis-adapter',
      '@socket.io/redis-emitter',
      'socket.io',
      'socket.io-adapter',
    )
  const deps = depsArr.join(' ')

  const cmd = addCmdForPackageManager(options.packageManager) + ' '
  const devCmd = addCmdForPackageManager(options.packageManager, { dev: true })
  const prefix = process.env.CREATE_PSYCHIC_CORE_TEST === '1' ? 'cd howyadoin && ' : ''

  await sspawn(prefix + cmd + deps)
  await sspawn(prefix + devCmd + devDeps)
}
