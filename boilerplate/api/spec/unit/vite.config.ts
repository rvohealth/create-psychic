import '../../src/conf/loadEnv.js'

import babel, { defineRolldownBabelPreset } from '@rolldown/plugin-babel'
import { configDefaults, defineConfig, type ViteUserConfig } from 'vitest/config'

const decorators = defineRolldownBabelPreset({
  preset: () => ({
    plugins: [['@babel/plugin-proposal-decorators', { version: '2023-11' }]],
  }),
  rolldown: { filter: { code: '@' } },
})

const babelOptions = { presets: [decorators] } as Parameters<typeof babel>[0]
const babelPlugin = (await babel(babelOptions)) as unknown as NonNullable<ViteUserConfig['plugins']>[number]

// Spec files that call vi.mock, vi.doMock or vi.resetModules are named *.isolated.spec.ts and run in a
// process of their own (the unit-isolated project below); eslint.config.js forbids those calls in every
// other spec file. The pattern also matches the compiled .js files uspec:js runs.
const ISOLATED_SPECS = '**/*.isolated.spec.?(c|m)[jt]s?(x)'

export default defineConfig({
  plugins: [babelPlugin],
  test: {
    dir: './spec/unit',
    globals: true,
    setupFiles: ['luxon-jest-matchers', './spec/unit/setup/hooks.js'],
    fileParallelism: true,
    maxConcurrency: parseInt(process.env.DREAM_PARALLEL_TESTS || '1'),
    maxWorkers: parseInt(process.env.DREAM_PARALLEL_TESTS || '1'),
    watch: false,
    mockReset: true,
    clearMocks: true,
    restoreMocks: true,
    // if a spec uses vi.stubGlobal or vi.stubEnv, also set unstubGlobals: true and unstubEnvs: true
    printConsoleTrace: true,
    hookTimeout: 20000,
    testTimeout: 20000,
    // Spec files run in a new order each time, so a spec that depends on what another file did fails
    // early. To repeat a run's order, pass --sequence.seed=<the seed it printed>.
    sequence: { shuffle: { files: true } },

    globalSetup: './spec/unit/setup/globalSetup.js',

    // Both projects inherit everything above; include and exclude stay inside them, since Vitest merges
    // arrays into inline projects.
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          // Spec files share a process instead of starting one each, which makes the suite much faster.
          // A spec file must then put back anything it changes outside its tests (env vars, globals,
          // fake timers). To give every spec file its own process again, delete this line.
          isolate: false,
          exclude: [...configDefaults.exclude, ISOLATED_SPECS],
        },
      },
      { extends: true, test: { name: 'unit-isolated', isolate: true, include: [ISOLATED_SPECS] } },
    ],
  },
})
