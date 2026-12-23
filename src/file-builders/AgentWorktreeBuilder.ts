import * as fs from 'node:fs/promises'
import apiOnlyOptions from '../helpers/apiOnlyOptions.js'
import internalSrcPath from '../helpers/internalSrcPath.js'
import { NewPsychicAppCliOptions } from '../helpers/newPsychicApp.js'
import { replacePackageManagerInFileContents } from '../helpers/replacePackageManagerInFile.js'

export default class AgentWorktreeBuilder {
  public static async build(options: NewPsychicAppCliOptions): Promise<string> {
    const template = await fs.readFile(
      internalSrcPath('..', 'boilerplate', 'scripts', 'agent-worktree.mjs'),
      'utf8',
    )
    // Without --no-env-file, Bun puts api/.env in the environment of everything the script starts, where
    // it beats .env.test and the worktree's own env files.
    return replacePackageManagerInFileContents(template, options.packageManager)
      .replace('{{RUNTIME}}', options.runtime === 'bun' ? '-S bun --no-env-file' : 'node')
      .replace('{{API}}', apiOnlyOptions(options) ? '.' : 'api')
      .replace('{{WS_PORT}}', options.websockets ? '\n      WS_PORT: port + 1,' : '')
      .replaceAll('{{SCRIPT}}', 'scripts/agent-worktree.mjs')
  }
}
