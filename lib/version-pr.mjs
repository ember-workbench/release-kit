import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { CONFIG, callerInputs, workflowConfig } from './config.mjs'

// A candidate still needs an identity check against the configured release App.
export function versionPRApp(pr, repo) {
  if (pr?.user?.type !== 'Bot' || pr.head.repo?.full_name !== repo || pr.head.ref !== 'changeset-release/main' ||
      pr.base.repo?.full_name !== repo || pr.base.ref !== 'main') return null
  return /^([a-zA-Z0-9-]+)\[bot\]$/.exec(pr.user.login)?.[1] ?? null
}

const versionPattern = '(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)(?:-[A-Za-z0-9.-]+)?(?:\\+[A-Za-z0-9.-]+)?'
const version = new RegExp(`^${versionPattern}$`)
const range = new RegExp(`^(workspace:)?([~^=]?)(${versionPattern})$`)
const dependencyFields = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']

function isVersionUpdate(before, after, versions) {
  const oldManifest = structuredClone(before)
  const newManifest = structuredClone(after)
  if (oldManifest.version !== newManifest.version) {
    if (!version.test(oldManifest.version ?? '') || !version.test(newManifest.version ?? '')) return false
    delete oldManifest.version
    delete newManifest.version
  }

  for (const field of dependencyFields) {
    for (const [name, oldRange] of Object.entries(before[field] ?? {})) {
      const newRange = after[field]?.[name]
      if (oldRange === newRange) continue
      const previous = range.exec(oldRange)
      const next = range.exec(newRange ?? '')
      const updated = versions.get(name)
      if (!previous || !next || !updated || previous[1] !== next[1] || previous[2] !== next[2] ||
          updated.old === updated.new || next[3] !== updated.new) return false
      delete oldManifest[field][name]
      delete newManifest[field][name]
    }
  }

  return isDeepStrictEqual(oldManifest, newManifest)
}

export function isReleaseOnly(changes, manifests) {
  const versions = new Map()
  const changelogs = new Set(['CHANGELOG.md'])
  for (const [path, { before, after }] of manifests) {
    changelogs.add(join(dirname(path), 'CHANGELOG.md'))
    if (before.name && before.name === after.name) versions.set(before.name, { old: before.version, new: after.version })
  }

  return changes.length > 0 && changes.every(([status, path]) => {
    if (status === 'D' && /^\.changeset\/(?!README\.md$)[\w.-]+\.md$/.test(path)) return true
    if (changelogs.has(path) && (status === 'A' || status === 'M')) return true
    const manifest = manifests.get(path)
    return status === 'M' && manifest && isVersionUpdate(manifest.before, manifest.after, versions)
  })
}

export class InvalidVersion extends Error {}

// Both the PR merge preview and the final merge must describe the same kind of release.
export function checkReleaseDiff(base, head, cwd = process.cwd(), config) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  const read = (ref, path) => JSON.parse(git('show', ref + ':' + path))
  const fields = git('diff', '--name-status', '-z', '--no-renames', base, head).split('\0')
  const changes = new Map()
  for (let i = 0; i < fields.length - 1; i += 2) changes.set(fields[i + 1], fields[i])
  if (changes.has(CONFIG)) return false
  const paths = git('ls-tree', '-r', '-z', '--name-only', base).split('\0')
  if (!config) {
    const inputs = paths.includes(CONFIG) && callerInputs(git('show', base + ':' + CONFIG))
    // Standalone CI can verify a conventional npm workspace without a release caller.
    config = inputs ? workflowConfig(inputs, process.env.GITHUB_REPOSITORY) : { npm: { packagesDir: 'packages' } }
  }
  const prefix = config.npm && config.npm.packagesDir + '/'
  const manifests = new Map()
  const targets = []
  for (const path of paths) {
    if (path !== 'package.json' && !path.endsWith('/package.json')) continue
    const npm = prefix && path.startsWith(prefix) && /^[^/]+\/package\.json$/.test(path.slice(prefix.length))
    const app = path === config.app?.version
    if (!npm && !app && !changes.has(path)) continue
    if (changes.has(path) && changes.get(path) !== 'M') return false
    const before = read(base, path)
    // Changesets also updates private examples and companion apps outside packages/*.
    if (!npm && !app && path !== 'package.json' && !before.private) return false
    const after = changes.has(path) ? read(head, path) : before
    manifests.set(path, { before, after })
    if (app || (npm && !before.private)) targets.push({ before, after })
  }
  const diff = Array.from(changes, ([path, status]) => [status, path])
  if (!targets.length || !isReleaseOnly(diff, manifests)) return false
  const next = targets[0]?.after.version
  if (!next || targets.some(({ before, after }) => after.version !== next || before.version === next)) {
    throw new InvalidVersion('All public packages and the configured app must move to one new version')
  }
  return true
}
