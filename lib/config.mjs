// Read the consumer release settings and discover its npm workspace packages.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const CONFIG = '.github/workflows/release.yml'

/** Find the nearest ancestor with a release workflow. */
export function findRoot(start) {
  let root = start
  while (!existsSync(join(root, CONFIG)) && dirname(root) !== root) root = dirname(root)
  return existsSync(join(root, CONFIG)) ? root : null
}

// A relative path in the repo, with no `.` or `..` part.
const isPath = value =>
  typeof value === 'string' &&
  value.split('/').every(part => /^[\w.-]+$/.test(part) && part !== '.' && part !== '..')

const isCommand = value => typeof value === 'string' && value.trim() !== '' && !/[\n\r]/.test(value)
const words = text => text?.trim().split(/\s+/).filter(Boolean) ?? []

export function parsePackages(text, registry) {
  if (!text) return []
  const entries = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const [dir, name, gemspec, ...extra] = words(line)
    if (!name || extra.length || (gemspec && registry !== 'rubygems')) {
      throw new Error(`${registry}: expected directory and package name`)
    }
    if (!isPath(dir) || !/^[A-Za-z0-9][\w.-]*$/.test(name)) throw new Error(`Invalid ${registry} entry: ${line}`)
    if (gemspec && !/^[\w.-]+\.gemspec$/.test(gemspec)) throw new Error(`Invalid rubygems gemspec: ${gemspec}`)
    if (entries.some(item => item.dir === dir || item.name === name)) throw new Error(`Duplicate ${registry} entry: ${line}`)
    entries.push(registry === 'rubygems' ? { dir, name, gemspec: gemspec ?? `${name}.gemspec` } : { dir, name })
  }
  if (!entries.length) throw new Error(`Empty ${registry} declaration`)
  return entries
}

// The release gate reads only version sources. It does not inspect the caller's jobs.
export function versionSources(files = 'packages/*') {
  let npm = null
  let app = null
  for (const path of words(files)) {
    if (!npm && path.endsWith('/*') && isPath(path.slice(0, -2))) npm = { packagesDir: path.slice(0, -2) }
    else if (!app && isPath(path) && /(^|\/)package\.json$/.test(path)) app = { version: path }
    else throw new Error(`Invalid version-files entry: ${path}`)
  }
  if (!npm && !app) throw new Error('version-files needs a package pattern or an app manifest')
  return { npm, app }
}

export function workflowConfig(inputs, repository) {
  const repo = inputs.repo || repository
  const node = String(inputs['node-version'] || '24')
  const prebuild = inputs.prebuild || null
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) throw new Error('repo must be owner/name')
  if (!/^\d+(\.\d+){0,2}$/.test(node)) throw new Error('Invalid node-version')
  if (prebuild && !isCommand(prebuild)) throw new Error('prebuild must be one line of shell')
  if (!inputs.npm && !inputs.app) throw new Error('release workflow needs npm or app')

  let npm = null
  if (inputs.npm) {
    const packages = inputs['npm-packages'] || 'packages/*'
    const build = inputs['npm-build'] || 'pnpm build'
    const legalFiles = words(inputs['legal-files'])
    if (typeof packages !== 'string' || !packages.endsWith('/*') || !isPath(packages.slice(0, -2)))
      throw new Error('npm-packages must be a folder followed by /*')
    if (inputs['npm-tag'] && inputs['npm-tag'] !== 'fixed') throw new Error('npm-tag must be fixed')
    if (!isCommand(build)) throw new Error('npm-build must be one line of shell')
    if (!legalFiles.every(file => /^[\w.-]+$/.test(file))) throw new Error('legal-files must contain file names')
    npm = { packages, packagesDir: packages.slice(0, -2), tag: 'fixed', build, legalFiles }
  }

  let app = null
  if (inputs.app) {
    const version = inputs['app-version'] || 'app/package.json'
    const build = inputs['app-build']
    const artifacts = inputs['app-artifacts']
    const os = words(inputs['app-os'] || 'ubuntu-latest')
    if (!isPath(version) || !/(^|\/)package\.json$/.test(version)) throw new Error('app-version must point to package.json')
    if (!isCommand(build)) throw new Error('app-build must be one line of shell')
    if (typeof artifacts !== 'string' || !artifacts.split('/').every(part => /^[\w.*-]+$/.test(part) && part !== '.' && part !== '..'))
      throw new Error('app-artifacts must be a glob in the repository')
    if (!os.length || !os.every(name => /^[\w.-]+$/.test(name))) throw new Error('Invalid app-os')
    app = { version, build, artifacts, os }
  }

  const pypi = parsePackages(inputs.pypi, 'pypi')
  const rubygems = parsePackages(inputs.rubygems, 'rubygems')
  const rubygemsOwner = inputs['rubygems-owner'] ? String(inputs['rubygems-owner']) : null
  if (rubygemsOwner && (!/^\d+$/.test(rubygemsOwner) || !rubygems.length))
    throw new Error('rubygems-owner requires a numeric account ID and at least one gem')
  return { repo, slug: repo.split('/')[1], node, npm, prebuild, pypi, rubygems, rubygemsOwner, app }
}

// Only local tools parse the caller YAML.
const require = createRequire(import.meta.url)
export function parseWorkflow(text) {
  return require('yaml').parse(text, { maxAliasCount: 100 })
}

export function callerInputs(text) {
  const jobs = Object.values(parseWorkflow(text)?.jobs ?? {})
  const kit = 'ember-workbench/release-kit/'
  const caller = jobs.find(job => job.uses?.startsWith(kit + '.github/workflows/release.yml@'))
  if (!caller) return null
  const settings = { ...caller.with }
  const steps = jobs.flatMap(job => job.steps ?? [])
  const publisher = name => steps.find(step => step.uses?.startsWith(kit + 'actions/publish-' + name + '@'))?.with
  const npm = publisher('npm')
  const app = publisher('app')
  // Older pins declared all targets on the release job.
  if (!npm && !app) return settings
  if (npm) {
    settings.npm = true
    settings['npm-packages'] = npm.packages
    settings['npm-build'] = npm.build
    settings['legal-files'] = npm['legal-files']
    settings['node-version'] = npm['node-version'] || settings['node-version']
  }
  if (app) {
    settings.app = true
    settings['app-version'] = versionSources(settings['version-files']).app?.version
    settings['app-build'] = app.build
    settings['app-artifacts'] = app.artifacts
  }
  for (const job of jobs) {
    if (!job.uses?.startsWith(kit + '.github/workflows/build-distributions.yml@')) continue
    const { registry, packages } = job.with
    if (registry === 'pypi' || registry === 'rubygems') settings[registry] = packages
  }
  settings['rubygems-owner'] = publisher('rubygems')?.owner
  return settings
}

export function readConfig(root) {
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
