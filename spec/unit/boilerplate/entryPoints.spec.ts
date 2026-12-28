import { readFileSync } from 'fs'
import { join } from 'path'

// Reads a static entry-point boilerplate file (copied verbatim into generated apps).
function readBoilerplateEntryPoint(filename: string): string {
  const path = join(process.cwd(), 'boilerplate', 'api', 'src', filename)
  return readFileSync(path, 'utf8')
}

// All three entry points must share the same observable fatal behavior: a startup
// failure or fatal process error logs and exits nonzero. The boot path may not have
// a configured logger yet, so a console fallback in the start .catch is acceptable.
describe('boilerplate entry points (src/main.ts, src/worker.ts, src/ws.ts)', () => {
  context('src/main.ts', () => {
    it('exits nonzero when the start function rejects', () => {
      const main = readBoilerplateEntryPoint('main.ts')
      expect(main).toContain('start().catch(')
      expect(main).toContain('process.exit(1)')
    })

    it('installs fatal process handlers that log, gracefully stop the server, and exit 1', () => {
      const main = readBoilerplateEntryPoint('main.ts')
      expect(main).toContain(`process.on('uncaughtException'`)
      expect(main).toContain(`process.on('unhandledRejection'`)
      expect(main).toContain('await server.stop()')
    })
  })

  context('src/worker.ts', () => {
    it('exits nonzero when the start function rejects', () => {
      const worker = readBoilerplateEntryPoint('worker.ts')
      expect(worker).toContain('startBackgroundWorkers().catch(')
      expect(worker).toContain('process.exit(1)')
    })

    // Exiting at once would abandon the jobs that are already running, and they would stall.
    it('logs, then shuts down, then exits when the start function rejects', () => {
      const worker = readBoilerplateEntryPoint('worker.ts')
      const [, onFailedStart = ''] = worker.split('startBackgroundWorkers().catch(')

      const steps = [
        "console.error('Failed to start background workers:', err)",
        // reading the setting throws when start-up fails before the workers plugin is set up
        '\n  try {\n',
        'setTimeout(() => process.exit(1), ',
        'await background.shutdown()',
        '\n  process.exit(1)\n',
      ].map(step => onFailedStart.indexOf(step))

      expect(steps).not.toContain(-1)
      expect(steps).toEqual([...steps].sort((a, b) => a - b))
    })

    // A number copied here would end running jobs early in an app that raises its shutdown time.
    it("exits within the app's own shutdownTimeoutMs, even if the shutdown hangs", () => {
      const worker = readBoilerplateEntryPoint('worker.ts')
      expect(worker).toContain("import { background, PsychicAppWorkers } from '@rvoh/psychic-workers'")
      expect(worker).toContain(
        'setTimeout(() => process.exit(1), PsychicAppWorkers.getOrFail().shutdownTimeoutMs)',
      )
    })
  })

  context('src/ws.ts', () => {
    it('exits nonzero when the start function rejects', () => {
      const ws = readBoilerplateEntryPoint('ws.ts')
      expect(ws).toContain('startWs().catch(')
      expect(ws).toContain('process.exit(1)')
    })

    it('keeps its fatal process handlers (Cable does not install them)', () => {
      const ws = readBoilerplateEntryPoint('ws.ts')
      expect(ws).toContain(`process.on('uncaughtException'`)
      expect(ws).toContain(`process.on('unhandledRejection'`)
    })
  })
})
