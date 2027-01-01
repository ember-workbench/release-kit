import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkReleaseDiff, InvalidVersion, versionPRApp } from '../../lib/version-pr.mjs'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })

async function check() {
  const { GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_SHA } = process.env
  const clientId = process.env['INPUT_CLIENT-ID']
  if (GITHUB_EVENT_NAME !== 'pull_request' || !clientId) return false
  const { pull_request: pr } = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8'))
  const slug = versionPRApp(pr, GITHUB_REPOSITORY)
  if (!slug) return false

  // Pull-request jobs never receive the release App's private key.
  const response = await fetch(`${process.env.GITHUB_API_URL}/apps/${slug}`, {
    headers: { Authorization: `Bearer ${process.env.INPUT_TOKEN}`, Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw new Error(`GitHub App lookup returned ${response.status}`)
  const app = await response.json()
  if (app.slug !== slug || app.client_id !== clientId) return false

  // Use the exact PR merge GitHub would test, excluding changes already in its base.
  if (git('rev-parse', 'HEAD').trim() !== GITHUB_SHA) return false
  const [, base, head, ...extra] = git('rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ')
  if (base !== pr.base.sha || head !== pr.head.sha || extra.length) return false
  return checkReleaseDiff(base, 'HEAD')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let releaseOnly = false
  try {
    releaseOnly = await check()
  } catch (error) {
    if (error instanceof InvalidVersion) throw error
    console.warn(`Running full CI because the release diff could not be verified: ${error.message}`)
  }
  console.log(releaseOnly ? 'Version PR contains only release metadata' : 'Run full CI')
  appendFileSync(process.env.GITHUB_OUTPUT, `release-only=${releaseOnly}\n`)
}
