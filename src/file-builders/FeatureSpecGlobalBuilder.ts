import * as fs from 'node:fs/promises'
import internalSrcPath from '../helpers/internalSrcPath.js'
import { NewPsychicAppCliOptions } from '../helpers/newPsychicApp.js'
import { replacePackageManagerInFileContents } from '../helpers/replacePackageManagerInFile.js'

export default class FeatureSpecGlobalBuilder {
  public static async build({ options }: { appName: string; options: NewPsychicAppCliOptions }) {
    const contents = (
      await fs.readFile(
        internalSrcPath('..', 'boilerplate', 'api', 'spec', 'features', 'setup', 'globalSetup.ts'),
      )
    ).toString()

    return replacePackageManagerInFileContents(
      contents
        .replace('<PSYCHIC_IMPORTS>', psychicImports(options))
        .replace('<DEV_TOOLS_SETUP>', devToolsSetupContent(options))
        .replace('<DEV_TOOLS_TEARDOWN>', devToolsTeardownContent(options)),
      options.packageManager,
    )

    // TODO: replace yarn
  }
}

function psychicImports(options: NewPsychicAppCliOptions) {
  if (options.client === 'none' && options.adminClient === 'none' && options.internalClient === 'none') {
    return ''
  } else {
    return "\n\nimport AppEnv from '#conf/AppEnv.js'\nimport { PsychicDevtools } from '@rvoh/psychic/system'"
  }
}

function devToolsSetupContent(options: NewPsychicAppCliOptions) {
  const servers: { name: string; hostEnvVar: string }[] = []

  if (options.client !== 'none') servers.push({ name: 'client', hostEnvVar: 'CLIENT_APP_HOST' })
  if (options.adminClient !== 'none') servers.push({ name: 'admin', hostEnvVar: 'ADMIN_APP_HOST' })
  if (options.internalClient !== 'none') servers.push({ name: 'internal', hostEnvVar: 'INTERNAL_APP_HOST' })

  if (servers.length === 0) {
    return '  // global setup here...'
  }

  // npm requires `--` to forward CLI arguments to scripts
  const portFlag = options.packageManager === 'npm' ? '-- --port' : '--port'

  return servers
    .map(
      ({ name, hostEnvVar }) => `\
  const ${name}Port = new URL(AppEnv.string('${hostEnvVar}')).port
  await PsychicDevtools.launchDevServer('${name}FspecApp', {
    port: Number(${name}Port),
    cmd: \`{{PM}} ${name}:fspec ${portFlag} \${${name}Port}\`,
  })`,
    )
    .join('\n')
}

function devToolsTeardownContent(options: NewPsychicAppCliOptions) {
  const servers: string[] = []

  if (options.client !== 'none') servers.push('clientFspecApp')
  if (options.adminClient !== 'none') servers.push('adminFspecApp')
  if (options.internalClient !== 'none') servers.push('internalFspecApp')

  if (servers.length === 0) {
    return '  // global teardown here...'
  }

  return servers.map(s => `  PsychicDevtools.stopDevServer('${s}')`).join('\n')
}
