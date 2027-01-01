import { execFileSync, spawnSync } from 'node:child_process'
import { globSync, statSync } from 'node:fs'

const { GITHUB_REF_NAME: tag, GITHUB_REPOSITORY: repo, INPUT_ARTIFACTS: artifacts, INPUT_TOKEN: token } = process.env
if (!tag || !repo || !token) throw new Error('The tag, repository, and GitHub token are required')

const files = artifacts ? globSync(artifacts).filter(file => statSync(file).isFile()) : []
if (artifacts && !files.length) throw new Error(`No files matched ${artifacts}`)

const env = { ...process.env, GH_TOKEN: token }
const target = [tag, '--repo', repo]
const view = () => spawnSync('gh', ['release', 'view', ...target], { env, stdio: 'ignore' })
if (view().status !== 0) {
  const prerelease = tag.includes('-') ? ['--prerelease'] : []
  const created = spawnSync('gh', ['release', 'create', ...target, '--verify-tag', '--generate-notes', ...prerelease], {
    env, stdio: 'inherit',
  })
  // Another app runner or the npm job can create the release first.
  if (created.status !== 0 && view().status !== 0) throw new Error(`Could not create the GitHub release for ${tag}`)
}

if (files.length) {
  execFileSync('gh', ['release', 'upload', ...target, '--clobber', '--', ...files], { env, stdio: 'inherit' })
}
