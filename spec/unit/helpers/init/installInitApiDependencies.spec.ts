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

  // Vitest 5 declares an optional peer @types/node ^22 || >=24. Named with no range, npm keeps
  // an app's older range (create-next-app writes ^20) and fails the install with ERESOLVE.
  // The range is the one the template installs.
  it('installs an @types/node range that Vitest accepts', async () => {
    await installInitApiDependencies(initPsychicAppDefaults())

    expect(vi.mocked(sspawn)).toHaveBeenNthCalledWith(2, expect.stringMatching(/ @types\/node@\^26\.6\.3 /))
  })

  // An older release throws at boot, because it does not know the `requireBackgroundableDecorator`
  // setting that the copied workers initializer sets. The range is the one the template installs.
  it('installs a psychic-workers release that has every setting the initializer sets', async () => {
    await installInitApiDependencies({ ...initPsychicAppDefaults(), workers: true })

    expect(vi.mocked(sspawn)).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/ @rvoh\/psychic-workers@\^2\.12\.0 /),
    )
  })
})
