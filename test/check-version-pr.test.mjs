import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { checkReleaseDiff, isReleaseOnly } from '../lib/version-pr.mjs'

function writeCaller(root) {
  mkdirSync(join(root, '.github/workflows'), { recursive: true })
  writeFileSync(join(root, '.github/workflows/release.yml'), `jobs:
  release:
    uses: ember-workbench/release-kit/.github/workflows/release.yml@v1
    with:
      repo: example/cli
      npm: true
`)
}

test('only version and matching internal range changes qualify as release metadata', () => {
  const core = 'packages/core/package.json'
  const cli = 'packages/cli/package.json'
  const manifests = new Map([
    [core, { before: { name: 'core', version: '1.0.0' }, after: { name: 'core', version: '1.1.0' } }],
    [cli, {
      before: { name: 'cli', version: '1.0.0', dependencies: { core: '^1.0.0', react: '^19.0.0' } },
      after: { name: 'cli', version: '1.1.0', dependencies: { core: '^1.1.0', react: '^19.0.0' } },
    }],
  ])
  const changes = [['M', core], ['M', cli], ['A', 'packages/cli/CHANGELOG.md'], ['D', '.changeset/bump.md']]
  assert.equal(isReleaseOnly(changes, manifests), true)
  for (const path of ['src/index.mjs', 'pnpm-lock.yaml', '.github/workflows/ci.yml', '.changeset/config.json']) {
    assert.equal(isReleaseOnly([...changes, ['M', path]], manifests), false)
  }
  manifests.get(cli).after.dependencies.react = '^20.0.0'
  assert.equal(isReleaseOnly(changes, manifests), false)
  manifests.get(cli).after.dependencies.react = '^19.0.0'
  manifests.get(cli).after.dependencies.core = '^1.2.0'
  assert.equal(isReleaseOnly(changes, manifests), false)
})

test('checks the merged PR diff from the version bot and falls back for another PR', t => {
  const root = mkdtempSync(join(tmpdir(), 'release-kit-pr-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', ...args,
  ], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const file = path => join(root, path)
  git('init', '-b', 'main')
  mkdirSync(file('packages/cli'), { recursive: true })
  writeFileSync(file('packages/cli/package.json'), '{"name":"cli","version":"1.0.0"}')
  writeCaller(root)
  git('add', '.')
  git('commit', '-m', 'Base')
  git('switch', '-c', 'changeset-release/main')
  writeFileSync(file('packages/cli/package.json'), '{"name":"cli","version":"1.1.0"}')
  git('commit', '-am', 'Version')
  const head = git('rev-parse', 'HEAD')
  git('switch', 'main')
  writeFileSync(file('product.mjs'), 'export const product = true\n')
  git('add', 'product.mjs')
  git('commit', '-m', 'Unrelated main changes')
  const base = git('rev-parse', 'HEAD')
  git('merge', '--no-ff', '--no-edit', head)

  const command = fileURLToPath(new URL('../actions/check-version-pr/index.mjs', import.meta.url))
  const mock = file('mock-app.mjs')
  writeFileSync(mock, `globalThis.fetch = async (url, options) => {
    if (options.headers.Authorization !== 'Bearer read-only') throw new Error('Wrong token')
    if (url === 'https://api.github.com/apps/versioner') return Response.json({ slug: 'versioner', client_id: 'Iv1.expected' })
    if (url === 'https://api.github.com/apps/other') return Response.json({ slug: 'other', client_id: 'Iv1.other' })
    return new Response(null, { status: 404 })
  }`)
  const run = (login, clientId = 'Iv1.expected') => {
    writeFileSync(file('event.json'), JSON.stringify({ pull_request: {
      base: { sha: base, ref: 'main', repo: { full_name: 'example/cli' } },
      head: { sha: head, ref: 'changeset-release/main', repo: { full_name: 'example/cli' } },
      user: { login, type: login.endsWith('[bot]') ? 'Bot' : 'User' },
    } }))
    writeFileSync(file('output'), '')
    execFileSync(process.execPath, ['--import', mock, command], {
      cwd: root,
      env: { ...process.env, 'INPUT_CLIENT-ID': clientId, INPUT_TOKEN: 'read-only',
        GITHUB_API_URL: 'https://api.github.com', GITHUB_REPOSITORY: 'example/cli',
        GITHUB_EVENT_NAME: 'pull_request', GITHUB_SHA: git('rev-parse', 'HEAD'),
        GITHUB_EVENT_PATH: file('event.json'), GITHUB_OUTPUT: file('output') },
    })
    return readFileSync(file('output'), 'utf8').trim()
  }

  assert.equal(run('versioner[bot]'), 'release-only=true')
  assert.equal(run('versioner[bot]', ''), 'release-only=false')
  assert.equal(run('other[bot]'), 'release-only=false')
  assert.equal(run('inaccessible[bot]'), 'release-only=false')
  assert.equal(run('someone-else'), 'release-only=false')
})

test('standalone CI without a release workflow checks private examples and requires a single new public version', t => {
  const root = mkdtempSync(join(tmpdir(), 'release-diff-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const commit = () => {
    git('add', '.')
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Fixture')
    return git('rev-parse', 'HEAD')
  }
  const write = (dir, manifest) => {
    mkdirSync(join(root, dir), { recursive: true })
    writeFileSync(join(root, dir, 'package.json'), JSON.stringify(manifest))
  }
  git('init', '-b', 'main')
  write('packages/a', { name: 'a', version: '1.0.0' })
  write('packages/b', { name: 'b', version: '1.0.0' })
  write('examples/demo', { private: true, dependencies: { a: '^1.0.0' } })
  const base = commit()
  write('packages/a', { name: 'a', version: '1.1.0' })
  const partial = commit()
  assert.throws(() => checkReleaseDiff(base, partial, root), /one new version/)
  write('packages/b', { name: 'b', version: '1.1.0' })
  write('examples/demo', { private: true, dependencies: { a: '^1.1.0' } })
  assert.equal(checkReleaseDiff(base, commit(), root), true)
  writeFileSync(join(root, 'source.js'), 'export default true')
  assert.equal(checkReleaseDiff(base, commit(), root), false)
})
