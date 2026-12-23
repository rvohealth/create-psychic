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
    return replacePackageManagerInFileContents(template, options.packageManager)
      .replace('{{RUNTIME}}', options.runtime === 'bun' ? 'bun' : 'node')
      .replace('{{API}}', apiOnlyOptions(options) ? '.' : 'api')
      .replace('{{WS_PORT}}', options.websockets ? '\n      WS_PORT: port + 1,' : '')
      .replaceAll('{{SCRIPT}}', 'scripts/agent-worktree.mjs')
  }
}
