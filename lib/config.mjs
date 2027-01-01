// Read the consumer release settings and discover its npm workspace packages.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const CONFIG = '.github/workflows/release.yml'
// The settings of release workflow, with the default of each optional one.
const KEYS = ['repo', 'node', 'npm', 'app', 'prebuild', 'pypi', 'rubygems', 'rubygemsOwner']
const NPM_KEYS = ['packages', 'tag', 'build', 'legalFiles']
const APP_KEYS = ['version', 'build', 'artifacts', 'os']

/** The folder with release workflow, from `start` up. Null when there is none. */
export function findRoot(start) {
  let root = start
  while (!existsSync(join(root, CONFIG)) && dirname(root) !== root) root = dirname(root)
  return existsSync(join(root, CONFIG)) ? root : null
}

/** The problems of a release workflow, one line each. Empty when it is valid. */
export function validate(config) {
  const problems = []
  if (config === null || typeof config !== 'object' || Array.isArray(config))
    return ['release workflow is not an object']
  for (const key of Object.keys(config))
    if (!KEYS.includes(key)) problems.push(`release workflow: unknown key "${key}"`)
  if (!/^[\w.-]+\/[\w.-]+$/.test(config.repo ?? ''))
    problems.push('release workflow: "repo" must be "owner/name"')
  if (config.node !== undefined && !/^\d+(\.\d+){0,2}$/.test(String(config.node)))
    problems.push('release workflow: "node" must be a Node version, such as "24" or "24.11.1"')
  const npm = config.npm
  if (npm === undefined && config.app === undefined) problems.push('release workflow: "npm" or "app" is missing')
  else if (npm !== undefined && (!npm || typeof npm !== 'object')) problems.push('release workflow: "npm" must be an object')
  else if (npm !== undefined) {
    for (const key of Object.keys(npm))
      if (!NPM_KEYS.includes(key)) problems.push(`release workflow: unknown key "npm.${key}"`)
    if (!(typeof npm.packages === 'string' && npm.packages.endsWith('/*') && isPath(npm.packages.slice(0, -2))))
      problems.push('release workflow: "npm.packages" must be a folder and "/*", such as "packages/*"')
    if ((npm.tag ?? 'fixed') !== 'fixed')
      problems.push('release workflow: "npm.tag" can only be "fixed" (the v* tag is the version of each package)')
    if (npm.build !== undefined && !isCommand(npm.build))
      problems.push('release workflow: "npm.build" must be one line of shell')
    if (npm.legalFiles !== undefined && !isNames(npm.legalFiles))
      problems.push('release workflow: "npm.legalFiles" must be a list of file names')
  }
  const app = config.app
  if (app !== undefined && (!app || typeof app !== 'object')) problems.push('release workflow: "app" must be an object')
  else if (app !== undefined) {
    for (const key of Object.keys(app))
      if (!APP_KEYS.includes(key)) problems.push(`release workflow: unknown key "app.${key}"`)
    if (!(isPath(app.version) && /(^|\/)package\.json$/.test(app.version)))
      problems.push('release workflow: "app.version" must be the path of a package.json, such as "app/package.json"')
    if (!isCommand(app.build)) problems.push('release workflow: "app.build" must be one line of shell')
    // The glob goes into YAML and a shell line, so only these characters.
    if (!(typeof app.artifacts === 'string' && /^[\w.*-]+(\/[\w.*-]+)*$/.test(app.artifacts) && !app.artifacts.split('/').some(part => part === '.' || part === '..')))
      problems.push('release workflow: "app.artifacts" must be a glob in the repo, such as "desktop/out/make/**/*"')
    if (app.os !== undefined && !(Array.isArray(app.os) && app.os.length > 0 && app.os.every(os => typeof os === 'string' && /^[\w.-]+$/.test(os))))
      problems.push('release workflow: "app.os" must be a list of runner names, such as ["macos-latest"]')
  }
  if (config.prebuild !== undefined && !isCommand(config.prebuild))
    problems.push('release workflow: "prebuild" must be one line of shell')
  for (const registry of ['pypi', 'rubygems']) {
    const list = config[registry]
    if (list === undefined) continue
    if (!Array.isArray(list)) {
      problems.push(`release workflow: "${registry}" must be a list`)
      continue
    }
    list.forEach((entry, i) => {
      const at = `release workflow: ${registry}[${i}]`
      if (!isPath(entry?.dir)) problems.push(`${at} needs a "dir" in the repo`)
      if (!/^[A-Za-z0-9][\w.-]*$/.test(entry?.name ?? '')) problems.push(`${at} needs a "name"`)
      const allowed = registry === 'rubygems' ? ['dir', 'name', 'gemspec'] : ['dir', 'name']
      for (const key of Object.keys(entry ?? {}))
        if (!allowed.includes(key)) problems.push(`${at}: unknown key "${key}"`)
      if (entry?.gemspec !== undefined && !/^[\w.-]+\.gemspec$/.test(entry.gemspec))
        problems.push(`${at}: "gemspec" must be a file name that ends in .gemspec`)
    })
  }
  // The account that owns a new gem. RubyGems.org creates a gem through a pending trusted
  // publisher only when the workflow names its owner. Give the ID, not the handle: a handle can
  // change and come back on another account.
  const owner = config.rubygemsOwner
  if (owner !== undefined) {
    if (!/^\d+$/.test(String(owner)))
      problems.push(
        'release workflow: "rubygemsOwner" must be the ID of a RubyGems.org account (digits, on the page of its pending trusted publishers)',
      )
    if (!Array.isArray(config.rubygems) || config.rubygems.length === 0)
      problems.push('release workflow: "rubygemsOwner" needs a gem in "rubygems"')
  }
  return problems
}

// A relative path in the repo, with no `.` or `..` part.
const isPath = value =>
  typeof value === 'string' &&
  value.split('/').every(part => /^[\w.-]+$/.test(part) && part !== '.' && part !== '..')

// One line with no character that would end a YAML scalar or start a comment by surprise.
const isCommand = value => typeof value === 'string' && value.trim() !== '' && !/[\n\r]/.test(value)
const isNames = value =>
  Array.isArray(value) && value.every(name => typeof name === 'string' && /^[\w.-]+$/.test(name))

/** The settings with the defaults filled in. Throws on an invalid file. */
export function normalize(config) {
  const problems = validate(config)
  if (problems.length) throw new Error(problems.join('\n'))
  return {
    repo: config.repo,
    slug: config.repo.split('/')[1],
    node: String(config.node ?? '24'),
    npm: config.npm
      ? {
          packages: config.npm.packages,
          packagesDir: config.npm.packages.replace(/\/\*$/, ''),
          tag: 'fixed',
          build: config.npm.build ?? 'pnpm build',
          legalFiles: config.npm.legalFiles ?? [],
        }
      : null,
    prebuild: config.prebuild ?? null,
    pypi: config.pypi ?? [],
    rubygems: (config.rubygems ?? []).map(gem => ({ gemspec: `${gem.name}.gemspec`, ...gem })),
    app: config.app ? { ...config.app, os: config.app.os ?? ['ubuntu-latest'] } : null,
    rubygemsOwner: config.rubygemsOwner === undefined ? null : String(config.rubygemsOwner),
  }
}

const words = text => text?.trim().split(/\s+/).filter(Boolean) ?? []

function packages(text, registry) {
  if (!text) return []
  const entries = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const [dir, name, gemspec, ...extra] = words(line)
    if (!name || extra.length || (gemspec && registry !== 'rubygems')) {
      throw new Error(`${registry}: expected directory and package name`)
    }
    if (entries.some(item => item.dir === dir || item.name === name)) throw new Error(`Duplicate ${registry} entry: ${line}`)
    entries.push(gemspec ? { dir, name, gemspec } : { dir, name })
  }
  if (!entries.length) throw new Error(`Empty ${registry} declaration`)
  return entries
}

export function workflowConfig(inputs, repo) {
  return normalize({
    repo: inputs.repo || repo,
    node: inputs['node-version'] || undefined,
    npm: inputs.npm ? {
      packages: inputs['npm-packages'] || 'packages/*',
      build: inputs['npm-build'] || undefined,
      tag: inputs['npm-tag'] || 'fixed',
      legalFiles: words(inputs['legal-files']),
    } : undefined,
    app: inputs.app ? {
      version: inputs['app-version'] || 'app/package.json',
      build: inputs['app-build'], artifacts: inputs['app-artifacts'],
      os: inputs['app-os'] ? words(inputs['app-os']) : undefined,
    } : undefined,
    prebuild: inputs.prebuild || undefined,
    pypi: packages(inputs.pypi, 'pypi'),
    rubygems: packages(inputs.rubygems, 'rubygems'),
    rubygemsOwner: inputs['rubygems-owner'] || undefined,
  })
}

// Publishing jobs already have the inputs. Only the CLI and validation jobs need YAML.
const require = createRequire(import.meta.url)
export function parseWorkflow(text) {
  return require('yaml').parse(text, { maxAliasCount: 100 })
}

export function callerInputs(text) {
  const jobs = Object.values(parseWorkflow(text)?.jobs ?? {})
  const caller = jobs.find(job => job.uses?.startsWith('ember-workbench/release-kit/.github/workflows/release.yml@'))
  return caller ? caller.with ?? {} : null
}

export function readConfig(root) {
  if (process.env.RELEASE_INPUTS) return workflowConfig(JSON.parse(process.env.RELEASE_INPUTS), process.env.GITHUB_REPOSITORY)
  const inputs = callerInputs(readFileSync(join(root, CONFIG), 'utf8'))
  if (!inputs) throw new Error('No release-kit caller in ' + CONFIG)
  const remote = inputs.repo || process.env.GITHUB_REPOSITORY ||
    execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' }).trim()
      .match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/)?.[1]
  return workflowConfig(inputs, remote)
}

/**
 * Every workspace package under the npm folder, private ones included, as { dir, manifest }.
 * `read(path)` and `list(path)` read the repo; the defaults read the disk under `root`.
 */
export function npmWorkspace(config, { root, read, list } = {}) {
  read ??= path => readFileSync(join(root, path), 'utf8')
  list ??= path => (existsSync(join(root, path)) ? readdirSync(join(root, path)) : [])
  if (!config.npm) return [] // an app repo has no npm package
  const base = config.npm.packagesDir
  const out = []
  for (const dir of list(base).sort()) {
    let text
    try {
      text = read(`${base}/${dir}/package.json`)
    } catch {
      continue // a folder with no package.json (a stray build folder) is not a package
    }
    if (text === null || text === undefined) continue
    out.push({ dir: `${base}/${dir}`, manifest: JSON.parse(text) })
  }
  return out
}

/** The public packages: the ones that publish. */
export const publicPackages = workspace => workspace.filter(({ manifest }) => !manifest.private)
