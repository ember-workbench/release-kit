import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { callerInputs, versionSources, workflowConfig } from '../lib/config.mjs'

describe('consumer workflow inputs', () => {
  it('uses the standard npm layout and build', () => {
    assert.deepEqual(workflowConfig({ npm: true }, 'a/b'), {
      repo: 'a/b', slug: 'b', node: '24',
      npm: { packages: 'packages/*', packagesDir: 'packages', tag: 'fixed', build: 'pnpm build', legalFiles: [] },
      prebuild: null, pypi: [], rubygems: [], rubygemsOwner: null, app: null,
    })
  })

  it('validates the caller settings', () => {
    for (const [key, value] of Object.entries({
      repo: 'bad', 'node-version': 'latest', 'npm-packages': '../pkgs/*', 'npm-tag': 'independent',
      prebuild: 'a\nb', 'npm-build': 'a\nb', 'legal-files': '../LICENSE', pypi: '../dir x',
      rubygems: 'ruby/x x wrong.rb', 'rubygems-owner': '123',
    })) assert.throws(() => workflowConfig({ npm: true, [key]: value }, 'a/b'), new RegExp(key))
  })

  const app = { app: true, 'app-build': 'pnpm make', 'app-artifacts': 'out/*' }

  it('accepts a desktop app without npm', () => {
    const config = workflowConfig(app, 'a/b')
    assert.equal(config.npm, null)
    assert.deepEqual(config.app, {
      version: 'app/package.json', build: 'pnpm make', artifacts: 'out/*', os: ['ubuntu-latest'],
    })
    assert.throws(() => workflowConfig({}, 'a/b'), /npm or app/)
  })

  it('rejects invalid desktop inputs', () => {
    for (const [key, value] of Object.entries({
      'app-version': '../package.json', 'app-build': 'a\nb', 'app-artifacts': 'out/../*', 'app-os': 'mac/os',
    })) assert.throws(() => workflowConfig({ ...app, [key]: value }, 'a/b'), new RegExp(key))
  })

  it('uses the gem name for the default gemspec and checks the owner', () => {
    const inputs = { npm: true, rubygems: 'ruby/x x', 'rubygems-owner': 257293 }
    const config = workflowConfig(inputs, 'a/b')
    assert.equal(config.rubygemsOwner, '257293')
    assert.equal(config.rubygems[0].gemspec, 'x.gemspec')
    assert.throws(() => workflowConfig({ ...inputs, 'rubygems-owner': 'abc' }, 'a/b'), /rubygems-owner/)
  })

  it('keeps explicit package names, directories, gemspecs and build overrides', () => {
    const inputs = callerInputs(`jobs:
  release:
    uses: ember-workbench/release-kit/.github/workflows/release.yml@v1
    with:
      npm: true
      npm-packages: modules/*
      npm-build: pnpm build:release
      legal-files: LICENSE NOTICE
      node-version: '24.11.1'
      prebuild: pnpm prepack:native
      pypi: |
        python/ledger-core   ledger-py-core
      rubygems: ruby/adapter ledger-rails adapter.gemspec
      rubygems-owner: '257293'
`)
    assert.deepEqual(workflowConfig(inputs, 'example/ledger'), {
      repo: 'example/ledger', slug: 'ledger', node: '24.11.1', prebuild: 'pnpm prepack:native', app: null,
      npm: { packages: 'modules/*', packagesDir: 'modules', tag: 'fixed', build: 'pnpm build:release', legalFiles: ['LICENSE', 'NOTICE'] },
      pypi: [{ dir: 'python/ledger-core', name: 'ledger-py-core' }],
      rubygems: [{ dir: 'ruby/adapter', name: 'ledger-rails', gemspec: 'adapter.gemspec' }],
      rubygemsOwner: '257293',
    })
  })

  it('rejects incomplete or duplicate registry entries', () => {
    assert.throws(() => workflowConfig({ npm: true, pypi: 'python/core' }, 'a/b'), /name/)
    assert.throws(() => workflowConfig({ npm: true, rubygems: 'ruby/a x\nruby/b x' }, 'a/b'), /Duplicate/)
    assert.throws(() => workflowConfig({ npm: true, pypi: 'python/core core extra' }, 'a/b'), /expected/)
  })
})

it('reads only the selected version manifests', () => {
  assert.deepEqual(versionSources(), { npm: { packagesDir: 'packages' }, app: null })
  assert.deepEqual(versionSources('app/package.json'), { npm: null, app: { version: 'app/package.json' } })
  assert.deepEqual(versionSources('modules/* desktop/package.json'), {
    npm: { packagesDir: 'modules' }, app: { version: 'desktop/package.json' },
  })
  for (const path of ['', '../packages/*', 'invalid', 'a/* b/*']) assert.throws(() => versionSources(path))
})
