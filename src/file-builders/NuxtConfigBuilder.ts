import * as fs from 'node:fs/promises'

// Nuxt lets an environment variable override only a runtimeConfig key the config declares.
const ADDED_CONFIG = `
  buildDir: process.env.NUXT_BUILD_DIR ?? ".nuxt",
  // NUXT_PUBLIC_API_URL overrides apiUrl; the :fspec scripts in api/package.json set it
  runtimeConfig: { public: { apiUrl: "http://localhost:7777" } },`

export default class NuxtConfigBuilder {
  public static async build(pathToExistingNuxtConfig: string) {
    const contents = (await fs.readFile(pathToExistingNuxtConfig)).toString()

    // Handle empty config object: `defineNuxtConfig({})`
    const emptyConfigPattern = /defineNuxtConfig\(\s*\{\s*\}\s*\)/
    if (emptyConfigPattern.test(contents)) {
      return contents.replace(emptyConfigPattern, `defineNuxtConfig({${ADDED_CONFIG}\n})`)
    }

    // Handle config object with existing properties: `defineNuxtConfig({\n`
    return contents.replace(/defineNuxtConfig\(\s*\{/, `defineNuxtConfig({${ADDED_CONFIG}`)
  }
}
