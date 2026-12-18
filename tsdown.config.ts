/**
 * Standalone build config for the merged gomoku package: the node-half
 * library (lib/index.js) and the browser client bundle (lib/client.js),
 * replicating the harness's shared client preset
 * (packages/client/tsdown.client.ts): a closure-factory artifact calling
 * window.__ModuleLoader__.load({id, factory, meta}), with platform modules
 * resolved through the injected require (the loader module table) and CSS
 * Modules compiled by lightningcss and exposed through deferred stylesheet
 * metadata owned by the renderer.
 */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, relative, resolve as resolvePath, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transform } from 'lightningcss'
import { Rolldown, type UserConfig } from 'tsdown'

/** Plugin id (package name), stamped into the __ModuleLoader__.load handoff. */
const PLUGIN_ID = '@yejiming/dsh-gomoku'

/** Package root, independent of the directory from which the build starts. */
const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url))

/** Shared browser platform modules the shell and its immediate rows provide. */
const PLATFORM_MODULES = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-store', 'zod', '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-ui-slots', '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
] as const

/** A baseline package row answers both its package name and `<package>/client`. */
const isPlatformModule = (id: string): boolean => PLATFORM_MODULES.some(module =>
  id === module || id === `${module}/client`)

/** Virtual-id wrapper keeping module CSS away from tsdown's own css pipeline. */
const CSS_VIRTUAL_PREFIX = '\0dsh-css:'
const CSS_VIRTUAL_SUFFIX = '.mjs'

/** Replaced after bundling with the stylesheet metadata registration field. */
const STYLE_MARKER = '/*__dsh_gomoku_styles__*/'

/** Compiled stylesheet text retained until the renderer evaluates metadata. */
interface CompiledStyle {
  /** Package-relative stylesheet path used as its metadata key. */
  path: string
  /** Minified CSS text. */
  css: string
}

/** Compiled styles indexed by the virtual module that supplied their class map. */
const styles = new Map<string, CompiledStyle>()

/** Node-half library: the route plugin. */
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
 * hashed class map plus deferred stylesheet metadata for the renderer.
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
  // Table entries stay module-table requests; every other dependency inlines.
  deps: {
    neverBundle: isPlatformModule,
    alwaysBundle: (id: string) => !isPlatformModule(id),
  },
  plugins: [{
    // Bundle purity gate (mirror of the module-edge rules): platform seed
    // entries stay external, every other @deepseek-ai value import is a
    // build error — cross-plugin collaboration goes through cordis services.
    name: 'dsh-client-bundle-purity',
    resolveId(source: string) {
      if (!source.startsWith('@deepseek-ai/')) return null
        if (isPlatformModule(source)) return null
      throw new Error(
        `client bundle purity: "${source}" is not a platform module — cross-plugin value imports are forbidden; `
        + 'collaborate through cordis services (type-only imports are erased and never reach this gate)',
      )
    },
  }, {
    name: 'dsh-client-style-factory',
    renderChunk(code, chunk) {
      const marker = code.indexOf(STYLE_MARKER)
      if (marker < 0 || code.indexOf(STYLE_MARKER, marker + STYLE_MARKER.length) !== -1) {
        throw new Error(`tsdown: ${PLUGIN_ID}: missing or repeated style factory marker in ${chunk.fileName}`)
      }
      const resources = new Map<string, CompiledStyle>()
      for (const moduleId of Object.keys(chunk.modules)) {
        const style = styles.get(moduleId)
        if (style !== undefined) resources.set(style.path, style)
      }
      const expression = [...resources.values()].map(style =>
        `${JSON.stringify(style.path)}: { text: (context) => ${JSON.stringify(style.css)} }`).join(',')
      const output = new Rolldown.RolldownMagicString(code)
      output.overwrite(marker, marker + STYLE_MARKER.length,
        resources.size === 0 ? '' : `, meta: () => ({ stylesheets: {${expression}} })`)
      return output
    },
  }, {
    name: 'dsh-css-modules-inline',
    resolveId(source: string, importer: string | undefined) {
      if (!source.endsWith('.module.css')) return null
      const abs = importer !== undefined ? sourceAssetPath(source, importer) : source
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
      styles.set(virtualId, {
        path: relative(PACKAGE_DIR, fileId).split(sep).join('/'),
        css: code.toString(),
      })
      return { code: `export default ${JSON.stringify(classMap)};`, moduleSideEffects: 'no-treeshake' }
    },
  }],
  outputOptions: {
    entryFileNames: 'client.js',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(PLUGIN_ID)}, factory: (require) => {`,
    footer: `return module.exports; }${STYLE_MARKER} });`,
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
}

export default [nodeHalf, client]

/** Resolve an emitted JS asset import against its source-tree counterpart. */
function sourceAssetPath(source: string, importer: string): string {
  const emitted = resolvePath(dirname(importer), source)
  if (existsSync(emitted)) return emitted
  const marker = `${sep}lib${sep}types${sep}`
  const boundary = emitted.indexOf(marker)
  if (boundary < 0) return emitted
  return resolvePath(emitted.slice(0, boundary), 'src', emitted.slice(boundary + marker.length))
}
