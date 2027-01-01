import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { callerInputs, normalize, validate, workflowConfig } from '../lib/config.mjs'

describe('release workflow', () => {
  it('accepts the settings of the plan', () => {
    assert.deepEqual(
      validate({
        repo: 'ember-workbench/ember-lattice',
        npm: { packages: 'packages/*', tag: 'fixed' },
        prebuild: 'pnpm prepack:native',
        pypi: [{ dir: 'python/lattice-grid', name: 'lattice-grid' }],
        rubygems: [{ dir: 'ruby/lattice-grid', name: 'lattice-grid' }],
      }),
      [],
    )
  })

  it('names each problem', () => {
    const problems = validate({
      repo: 'lattice',
      npm: { packages: 'packages', tag: 'independent', extra: 1 },
      prebuild: 'a\nb',
      pypi: [{ dir: '../x' }],
      rubygems: {},
      rubygemsOwner: 'an-account-name',
      other: true,
    })
    for (const text of [
      /unknown key "other"/,
      /"repo" must be "owner\/name"/,
      /unknown key "npm\.extra"/,
      /"npm\.packages" must be a folder/,
      /"npm\.tag" can only be "fixed"/,
      /"prebuild" must be one line/,
      /pypi\[0\] needs a "dir"/,
      /pypi\[0\] needs a "name"/,
      /"rubygems" must be a list/,
      /"rubygemsOwner" must be the ID of a RubyGems\.org account/,
    ])
      assert.ok(problems.some(p => text.test(p)), `${text} in ${problems.join('; ')}`)
  })

  it('accepts an app with no npm, and needs npm or app', () => {
    assert.deepEqual(validate({ repo: 'ember-workbench/kiln', app: { version: 'app/package.json', build: 'pnpm package:desktop', artifacts: 'desktop/out/make/**/*', os: ['macos-latest'] } }), [])
    assert.deepEqual(validate({ repo: 'a/b' }), ['release workflow: "npm" or "app" is missing'])
  })

  it('names each problem of app', () => {
    const problems = validate({
      repo: 'a/b',
      app: { version: '../package.json', build: 'a\nb', artifacts: "out/*'; rm -rf /", os: [], extra: 1 },
    })
    for (const text of [
      /unknown key "app\.extra"/,
      /"app\.version" must be the path of a package\.json/,
      /"app\.build" must be one line of shell/,
      /"app\.artifacts" must be a glob/,
      /"app\.os" must be a list of runner names/,
    ])
      assert.ok(problems.some(p => text.test(p)), `${text} in ${problems.join('; ')}`)
    assert.ok(validate({ repo: 'a/b', app: { build: 'x', artifacts: 'out/*' } }).some(p => /"app\.version"/.test(p)))
    assert.ok(validate({ repo: 'a/b', app: { version: 'package.json', build: 'x', artifacts: '/etc/*' } }).some(p => /"app\.artifacts"/.test(p)))
    assert.ok(validate({ repo: 'a/b', app: { version: 'package.json', build: 'x', artifacts: 'out/*', os: ['mac os'] } }).some(p => /"app\.os"/.test(p)))
  })

  it('takes a RubyGems.org owner only with a gem to publish', () => {
    const gems = { repo: 'a/b', npm: { packages: 'packages/*' }, rubygems: [{ dir: 'ruby/x', name: 'x' }] }
    assert.deepEqual(validate({ ...gems, rubygemsOwner: '257293' }), [])
    assert.deepEqual(normalize({ ...gems, rubygemsOwner: 257293 }).rubygemsOwner, '257293')
    assert.match(
      validate({ repo: 'a/b', npm: { packages: 'packages/*' }, rubygemsOwner: '257293' }).join('\n'),
      /"rubygemsOwner" needs a gem in "rubygems"/,
    )
  })

  it('fills in the defaults', () => {
    assert.deepEqual(normalize({ repo: 'a/b', npm: { packages: 'pkgs/*' }, rubygems: [{ dir: 'ruby/x', name: 'x' }] }), {
      repo: 'a/b',
      slug: 'b',
      node: '24',
      npm: { packages: 'pkgs/*', packagesDir: 'pkgs', tag: 'fixed', build: 'pnpm build', legalFiles: [] },
      prebuild: null,
      pypi: [],
      rubygems: [{ dir: 'ruby/x', name: 'x', gemspec: 'x.gemspec' }],
      app: null,
      rubygemsOwner: null,
    })
    assert.deepEqual(normalize({ repo: 'a/b', app: { version: 'package.json', build: 'pnpm make', artifacts: 'out/*' } }).app, {
      version: 'package.json',
      build: 'pnpm make',
      artifacts: 'out/*',
      os: ['ubuntu-latest'],
    })
    assert.equal(normalize({ repo: 'a/b', app: { version: 'package.json', build: 'pnpm make', artifacts: 'out/*' } }).npm, null)
  })
})

describe('consumer workflow inputs', () => {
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
    assert.deepEqual(workflowConfig(inputs, 'example/ledger'), normalize({
      repo: 'example/ledger', node: '24.11.1', prebuild: 'pnpm prepack:native',
      npm: { packages: 'modules/*', build: 'pnpm build:release', legalFiles: ['LICENSE', 'NOTICE'] },
      pypi: [{ dir: 'python/ledger-core', name: 'ledger-py-core' }],
      rubygems: [{ dir: 'ruby/adapter', name: 'ledger-rails', gemspec: 'adapter.gemspec' }],
      rubygemsOwner: '257293',
    }))
  })

  it('does not enable undeclared publishers', () => {
    assert.deepEqual(workflowConfig({ npm: true }, 'a/b'), normalize({ repo: 'a/b', npm: { packages: 'packages/*' } }))
    const app = { app: true, 'app-build': 'pnpm make', 'app-artifacts': 'out/*', 'app-os': 'macos-latest' }
    assert.deepEqual(workflowConfig(app, 'a/b'), normalize({
      repo: 'a/b', app: { version: 'app/package.json', build: 'pnpm make', artifacts: 'out/*', os: ['macos-latest'] },
    }))
    assert.throws(() => workflowConfig({ npm: true, pypi: 'python/core' }, 'a/b'), /name/)
    assert.throws(() => workflowConfig({ npm: true, rubygems: 'ruby/a x\nruby/b x' }, 'a/b'), /Duplicate/)
    assert.throws(() => workflowConfig({ npm: true, pypi: 'python/core core extra' }, 'a/b'), /expected/)
  })
})
