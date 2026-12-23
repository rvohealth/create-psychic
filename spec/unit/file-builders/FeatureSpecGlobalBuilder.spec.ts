import FeatureSpecGlobalBuilder from '../../../src/file-builders/FeatureSpecGlobalBuilder.js'
import { NewPsychicAppCliOptions } from '../../../src/helpers/newPsychicApp.js'
import expectToMatchFixture from '../../helpers/expectToMatchFixture.js'

describe('FeatureSpecGlobalBuilder', () => {
  const baseOptions: NewPsychicAppCliOptions = {
    packageManager: 'yarn',
    workers: false,
    websockets: false,
    claudePsychicSkill: false,
    agentsPsychicSkill: false,
    client: 'none',
    adminClient: 'none',
    internalClient: 'none',
    primaryKeyType: 'bigint',
  }

  describe('.build', () => {
    context('basic', () => {
      it('adds client fspec devserver to boilerplate', async () => {
        const options: NewPsychicAppCliOptions = { ...baseOptions }
        const res = await FeatureSpecGlobalBuilder.build({ appName: 'howyadoin', options })

        await expectToMatchFixture('expected-files/spec/features/setup/globalSetup-basic.ts', res)
      })
    })

    context('with client', () => {
      it('adds client fspec devserver to boilerplate', async () => {
        const options: NewPsychicAppCliOptions = { ...baseOptions, client: 'react' }
        const res = await FeatureSpecGlobalBuilder.build({ appName: 'howyadoin', options })

        await expectToMatchFixture('expected-files/spec/features/setup/globalSetup-with-client.ts', res)
      })
    })

    context('with admin', () => {
      it('adds admin fspec devserver to boilerplate', async () => {
        const options: NewPsychicAppCliOptions = { ...baseOptions, adminClient: 'react' }
        const res = await FeatureSpecGlobalBuilder.build({ appName: 'howyadoin', options })

        await expectToMatchFixture('expected-files/spec/features/setup/globalSetup-with-admin.ts', res)
      })
    })

    context('with both client AND admin', () => {
      it('adds both admin and client fspec devservers to boilerplate', async () => {
        const options: NewPsychicAppCliOptions = { ...baseOptions, client: 'react', adminClient: 'react' }
        const res = await FeatureSpecGlobalBuilder.build({ appName: 'howyadoin', options })

        await expectToMatchFixture(
          'expected-files/spec/features/setup/globalSetup-with-client-and-admin.ts',
          res,
        )
      })
    })

    context('with internal', () => {
      it('adds internal fspec devserver to boilerplate', async () => {
        const options: NewPsychicAppCliOptions = { ...baseOptions, internalClient: 'react' }
        const res = await FeatureSpecGlobalBuilder.build({ appName: 'howyadoin', options })

        await expectToMatchFixture('expected-files/spec/features/setup/globalSetup-with-internal.ts', res)
      })
    })

    context('with both client AND internal', () => {
      it('adds both internal and client fspec devservers to boilerplate', async () => {
        const options: NewPsychicAppCliOptions = { ...baseOptions, client: 'react', internalClient: 'react' }
        const res = await FeatureSpecGlobalBuilder.build({ appName: 'howyadoin', options })

        await expectToMatchFixture(
          'expected-files/spec/features/setup/globalSetup-with-client-and-internal.ts',
          res,
        )
      })
    })

    it.each([
      ['npm', 'npm run client:fspec -- --port ${clientPort}'],
      ['pnpm', 'pnpm client:fspec --port ${clientPort}'],
      ['bun', 'bun run client:fspec --port ${clientPort}'],
    ] as const)('passes the port through to the front end for %s', async (packageManager, command) => {
      const options: NewPsychicAppCliOptions = { ...baseOptions, packageManager, client: 'react' }
      const res = await FeatureSpecGlobalBuilder.build({ appName: 'howyadoin', options })

      expect(res).toContain(`cmd: \`${command}\``)
    })
  })
})
