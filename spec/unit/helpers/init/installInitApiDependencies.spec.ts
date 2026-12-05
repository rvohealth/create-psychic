import installInitApiDependencies from '../../../../src/helpers/init/installInitApiDependencies.js'
import sspawn from '../../../../src/helpers/sspawn.js'
import initPsychicAppDefaults from '../../../helpers/initPsychicAppDefaults.js'

vi.mock('../../../../src/helpers/sspawn.js', () => ({ default: vi.fn() }))

describe('installInitApiDependencies', () => {
  it('installs the supported Vitest range', async () => {
    await installInitApiDependencies(initPsychicAppDefaults())

    expect(vi.mocked(sspawn)).toHaveBeenNthCalledWith(2, expect.stringContaining('vitest@^5.1.2'))
  })

  // Vitest 5 made vite a peer dependency, and yarn does not install peers, so without it
  // a yarn app's uspec cannot start Vitest. The range is the one the template installs.
  it('installs vite beside Vitest', async () => {
    await installInitApiDependencies(initPsychicAppDefaults())

    expect(vi.mocked(sspawn)).toHaveBeenNthCalledWith(2, expect.stringMatching(/ vite@\^8\.3\.0 /))
  })
})
