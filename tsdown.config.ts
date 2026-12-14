/**
 * Standalone build config for the gomoku package: the node-half library
 * (lib/index.js) and the browser client bundle (lib/client.js), matching the
 * harness's client bundle format: a closure-factory artifact calling
 * window.__ModuleLoader__.load({ id, factory, meta }), with platform modules
 * resolved through the injected require (the loader module table) and CSS
 * Modules compiled by lightningcss and exposed via meta.stylesheets for the
 * renderer's DocumentStyles manager.
 */
import { readFile } from 'node:fs/promises'
import { dirname, relative, resolve as resolvePath, sep } from 'node:path'
import { transform } from 'lightningcss'
import type { UserConfig } from 'tsdown'

/** Plugin id (package name), stamped into the __ModuleLoader__.load handoff. */
const PLUGIN_ID = '@yejiming/dsh-gomoku'

/** Compiled CSS stylesheets collected for the browser bundle's meta.stylesheets. */
const moduleStylesheets: { path: string; css: string }[] = []

/** Shared browser platform modules the shell seeds into the frozen module table. */
const PLATFORM_MODULES = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
] as const

/** Virtual-id wrapper keeping module CSS away from tsdown's own css pipeline. */
const CSS_VIRTUAL_PREFIX = '\0dsh-css:'
const CSS_VIRTUAL_SUFFIX = '.mjs'

/** Node-half library: the route plugin and move lifecycle. */
const nodeHalf: UserConfig = {
  name: PLUGIN_ID,
  entry: { index: 'src/index.ts' },
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
}

/**
 * Browser bundle: CJS closure-factory artifact. Externals resolve from the
 * loader module table; everything else inlines. CSS Modules compile to a
 * hashed class map plus deferred stylesheet descriptors in meta.stylesheets.
 */
const client: UserConfig = {
  name: `${PLUGIN_ID}/client`,
  entry: { client: 'src/client/index.ts' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  dts: false,
  sourcemap: true,
  clean: false,
  external: [...PLATFORM_MODULES],
  // No opinion for table entries (external wins above); bundle everything else.
  noExternal: (id: string) => PLATFORM_MODULES.includes(id as (typeof PLATFORM_MODULES)[number]) ? undefined : true,
  plugins: [{
    name: 'dsh-css-modules-reset',
    buildStart() {
      moduleStylesheets.length = 0
    },
  }, {
    // Bundle purity gate (mirror of the module-edge rules): platform seed
    // entries stay external, every other @deepseek-ai value import is a
    // build error — cross-plugin collaboration goes through cordis services.
    name: 'dsh-client-bundle-purity',
    resolveId(source: string) {
      if (!source.startsWith('@deepseek-ai/')) return null
      if (PLATFORM_MODULES.includes(source as (typeof PLATFORM_MODULES)[number])) return null
      throw new Error(
        `client bundle purity: "${source}" is not a platform module — cross-plugin value imports are forbidden; `
        + 'collaborate through cordis services (type-only imports are erased and never reach this gate)',
      )
    },
  }, {
    name: 'dsh-css-modules-inline',
    resolveId(source: string, importer: string | undefined) {
      if (!source.endsWith('.module.css')) return null
      const abs = source.startsWith('.') && importer !== undefined
        ? resolvePath(dirname(importer), source)
        : source
      return CSS_VIRTUAL_PREFIX + abs + CSS_VIRTUAL_SUFFIX
    },
    async load(virtualId: string) {
      if (!virtualId.startsWith(CSS_VIRTUAL_PREFIX)) return null
      const fileId = virtualId.slice(CSS_VIRTUAL_PREFIX.length, -CSS_VIRTUAL_SUFFIX.length)
      this.addWatchFile(fileId)
      const source = await readFile(fileId)
      const { code, exports: cssExports } = transform({
        filename: fileId,
        code: source,
        cssModules: { pattern: '[hash]_[local]' },
        minify: true,
      })
      const classMap: Record<string, string> = {}
      for (const [local, entry] of Object.entries(cssExports ?? {})) classMap[local] = entry.name
      const stylePath = relative(process.cwd(), fileId).split(sep).join('/')
      const cssText = code.toString()
      const existing = moduleStylesheets.findIndex(item => item.path === stylePath)
      if (existing >= 0) moduleStylesheets[existing] = { path: stylePath, css: cssText }
      else moduleStylesheets.push({ path: stylePath, css: cssText })
      return `export default ${JSON.stringify(classMap)};\n`
    },
  }],
  outputOptions: {
    entryFileNames: 'client.js',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(PLUGIN_ID)}, factory: (require) => {`,
    footer: () => {
      const entries = moduleStylesheets.map(({ path, css }) =>
        `${JSON.stringify(path)}: { text: () => (${JSON.stringify(css)}) }`,
      )
      return `return module.exports; }, meta: () => ({ stylesheets: { ${entries.join(', ')} } }) });`
    },
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
}

export default [nodeHalf, client]
