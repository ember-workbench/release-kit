import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { checkReleaseDiff, isReleaseOnly, releaseVersion } from '../lib/version-pr.mjs'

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

test('automatic tagging requires a shared new version and rejects product changes', t => {
  const config = { npm: { packagesDir: 'packages' } }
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
  assert.throws(() => releaseVersion(config, root), /share one release version/)
  assert.throws(() => checkReleaseDiff(base, partial, root, config), /one new version/)
  write('packages/b', { name: 'b', version: '1.1.0' })
  write('examples/demo', { private: true, dependencies: { a: '^1.1.0' } })
  assert.equal(checkReleaseDiff(base, commit(), root, config), true)
  writeFileSync(join(root, 'source.js'), 'export default true')
  assert.equal(checkReleaseDiff(base, commit(), root, config), false)
})

test('a desktop-only tag uses the app manifest', t => {
  const root = mkdtempSync(join(tmpdir(), 'app-release-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const config = { app: { version: 'app/package.json' } }
  mkdirSync(join(root, 'app'))
  writeFileSync(join(root, config.app.version), '{"version":"1.2.3-beta.1"}')
  assert.equal(releaseVersion(config, root), '1.2.3-beta.1')
  writeFileSync(join(root, config.app.version), '{"version":"latest"}')
  assert.throws(() => releaseVersion(config, root), /share one release version/)
})
