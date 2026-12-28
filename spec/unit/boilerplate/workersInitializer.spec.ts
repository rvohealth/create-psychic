import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function readBoilerplateWorkersInitializer(): string {
  const path = join(
    process.cwd(),
    'boilerplate',
    'api',
    'src',
    'conf',
    'initializers',
    'workers.ts',
  )
  return readFileSync(path, 'utf8')
}

describe('boilerplate/api/src/conf/initializers/workers.ts', () => {
  it('uses one worker with concurrency ten by default', () => {
    const initializer = readBoilerplateWorkersInitializer()
    const defaultWorkstream = initializer.match(/defaultWorkstream:\s*\{([\s\S]*?)\n\s*\},/)?.[1]

    expect(defaultWorkstream).toBeDefined()
    expect(defaultWorkstream).toMatch(/\bworkerCount:\s*1\b/)
    expect(defaultWorkstream).toMatch(/\bconcurrency:\s*10\b/)
  })

  it('gives a worker process 25 seconds to shut down, within a 30 second platform kill timer', () => {
    const initializer = readBoilerplateWorkersInitializer()

    expect(initializer).toMatch(/^ {2}workersApp\.set\('shutdownTimeoutMs', 25000\)$/m)
  })

  it('lets only methods marked @Backgroundable run as background jobs', () => {
    const initializer = readBoilerplateWorkersInitializer()

    expect(initializer).toMatch(/^ {2}workersApp\.set\('requireBackgroundableDecorator', true\)$/m)
  })
})
