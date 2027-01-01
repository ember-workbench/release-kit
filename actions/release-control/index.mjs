import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { CONFIG, npmWorkspace, parseWorkflow, publicPackages, readConfig } from '../../lib/config.mjs'
import { checkReleaseDiff, versionPRApp } from '../../lib/version-pr.mjs'

export async function verifyMainCI(request, { repo, sha }) {
  const query = new URLSearchParams({ branch: 'main', event: 'push', head_sha: sha, per_page: '100' })
  const { workflow_runs: runs } = await request(`/repos/${repo}/actions/workflows/ci.yml/runs?${query}`)
  const latest = runs
    .filter(run => run.head_sha === sha && run.head_branch === 'main' && run.event === 'push' && run.head_repository?.full_name === repo)
    .sort((a, b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt)[0]
  if (!latest) return 'ci.yml: no run for this main push'
  if (latest.status !== 'completed') return `ci.yml: ${latest.status}`
  return latest.conclusion === 'success' ? null : `ci.yml: ${latest.conclusion}`
}

export async function mergedVersionPR(request, { repo, sha }) {
  const prs = await request(`/repos/${repo}/commits/${sha}/pulls?per_page=100`)
  return prs.find(pr => pr.merged_at && pr.merge_commit_sha === sha && versionPRApp(pr, repo)) ?? null
}

export async function createVersionTag(request, { repo, sha, version }) {
  const name = `v${version}`
  const refPath = `/repos/${repo}/git/ref/tags/${encodeURIComponent(name)}`
  let ref = await request(refPath, { allowMissing: true })
  if (!ref) {
    try {
      await request(`/repos/${repo}/git/refs`, { method: 'POST', body: { ref: `refs/tags/${name}`, sha } })
      return true
    } catch (error) {
      if (error.status !== 422) throw error
      ref = await request(refPath, { allowMissing: true })
      if (!ref) throw error
    }
  }
  const target = ref.object.type === 'tag'
    ? (await request(`/repos/${repo}/git/tags/${ref.object.sha}`)).object
    : ref.object
  if (target.type !== 'commit' || target.sha !== sha) {
    throw new Error(`${name} already points to ${target.sha}, not ${sha}`)
  }
  return false
}

export function releaseVersion(config, root) {
  const versions = publicPackages(npmWorkspace(config, { root })).map(({ manifest }) => manifest.version)
  if (config.app) versions.push(JSON.parse(readFileSync(join(root, config.app.version), 'utf8')).version)
  const [version] = versions
  if (!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?$/.test(version ?? '') ||
      versions.some(value => value !== version)) {
    throw new Error('All public packages and the configured app must share one release version')
  }
  return version
}

function githubRequest(base, token) {
  return async (path, { method = 'GET', body, allowMissing } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
      },
      body: body && JSON.stringify(body),
    })
    if (allowMissing && res.status === 404) return null
    if (!res.ok) throw Object.assign(new Error(`${method} ${path} returned ${res.status}`), { status: res.status })
    return res.json()
  }
}

function output(name, value) {
  appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`)
}

async function main() {
  const { GITHUB_REPOSITORY: repo, GITHUB_API_URL: base, INPUT_TOKEN: token, INPUT_OPERATION: operation,
    GITHUB_EVENT_NAME: event, GITHUB_REF_NAME: refName } = process.env
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '') || !base || !token) throw new Error('GitHub repository, API URL and token are required')
  const request = githubRequest(base, token)
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const root = process.cwd()
  const config = readConfig(root)
  const mainTip = execFileSync('git', ['rev-parse', 'refs/remotes/origin/main'], { encoding: 'utf8' }).trim()
  execFileSync('git', ['merge-base', '--is-ancestor', sha, mainTip])

  if (operation !== 'check' && operation !== 'tag') throw new Error(`Unknown release operation: ${operation}`)
  if (config.pypi.length) requirePyPIJob(parseWorkflow(readFileSync(join(root, CONFIG), 'utf8')))
  const problem = await verifyMainCI(request, { repo, sha })
  if (problem) {
    if (operation === 'tag' || event === 'push') throw new Error(problem)
    console.log(`Waiting for main CI on ${sha}: ${problem}`)
    output('ready', false)
    return
  }

  if (operation === 'tag') {
    if (event !== 'workflow_run' || process.env.INPUT_SHA !== sha) throw new Error('The checked-out commit must match the verified main run')
    const tagToken = process.env['INPUT_TAG-TOKEN']
    if (!tagToken) throw new Error('A release App token is required to create a tag')
    const slug = process.env['INPUT_APP-SLUG']
    const pr = await mergedVersionPR(request, { repo, sha })
    if (!slug || versionPRApp(pr, repo) !== slug) throw new Error('Auto-tagging requires a version PR opened by the authenticated release App')
    if (!checkReleaseDiff(sha + '^1', sha, root, config)) throw new Error('Auto-tagging requires a release-only merge')
    const version = releaseVersion(config, root)
    const created = await createVersionTag(githubRequest(base, tagToken), { repo, sha, version })
    console.log(`v${version} ${created ? 'tagged' : 'already points to'} ${sha}`)
    return
  }

  if (event === 'push' && refName !== `v${releaseVersion(config, root)}`) throw new Error(`${refName} does not match the release version`)
  if (event === 'workflow_run') {
    const pr = await mergedVersionPR(request, { repo, sha })
    output('version-pr', pr?.number ?? '')
    const path = join(root, '.changeset')
    // Never refresh a PR from an older main run. A green release merge can still be tagged.
    const pending = sha === mainTip && existsSync(path) && readdirSync(path, { withFileTypes: true }).some(entry =>
      entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md')
    output('pending-changesets', pending)
  }
  if (config.app) output('app-runners', JSON.stringify(config.app.os))
  output('sha', sha)
  output('ready', true)
}

// The consumer owns the upload implementation. Only check the declared dependency.
export function requirePyPIJob(workflow) {
  const needs = workflow?.jobs?.pypi?.needs
  if (!workflow?.jobs?.release || ![needs].flat().includes('release')) {
    throw new Error('PyPI packages require a pypi upload job with needs: release in release.yml. See examples/release-with-pypi.yml')
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
