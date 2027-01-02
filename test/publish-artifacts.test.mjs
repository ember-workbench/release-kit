import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const publisher = fileURLToPath(new URL('../actions/publish-npm/publish.mjs', import.meta.url))

test('runs the consumer build command from the consumer root', t => {
  const root = mkdtempSync(join(tmpdir(), 'release-kit-build-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const packageDir = join(root, 'packages', 'cli')
  mkdirSync(packageDir, { recursive: true })
  const build = fileURLToPath(new URL('../actions/publish-npm/build.mjs', import.meta.url))
  const run = spawnSync(process.execPath, [build], { cwd: root, encoding: 'utf8',
    env: { ...process.env, GITHUB_REPOSITORY: 'example/cli', BUILD: 'printf "built" > packages/cli/output' },
   })
  assert.equal(run.status, 0, run.stderr)
  assert.equal(readFileSync(join(packageDir, 'output'), 'utf8'), 'built')
})

function verifyDryRun(t, dependencies) {
  const root = mkdtempSync(join(tmpdir(), 'release-kit-artifacts-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [name, deps] of [['core', {}], ['app', dependencies]]) {
    const path = join(root, 'packages', name)
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'package.json'), JSON.stringify({ name: `@release-kit-fixture/${name}`, version: '1.2.3', dependencies: deps }))
  }
  const bin = join(root, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'pnpm'), `#!/usr/bin/env node
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
const dir = process.argv[4]
const [packed] = JSON.parse(execFileSync('npm', ['pack', '--pack-destination', dir, '--ignore-scripts', '--json'], { encoding: 'utf8' }))
console.log(join(dir, packed.filename))
`, { mode: 0o755 })
  const registry = join(root, 'mock-registry.mjs')
  writeFileSync(registry, `globalThis.fetch = async url => {
    if (!String(url).startsWith('https://registry.npmjs.org/')) throw new Error('Unmocked registry request')
    return new Response(null, { status: 404 })
  }\n`)
  return spawnSync(process.execPath, ['--import', registry, publisher, '--verify-install', '--dry-run'], {
    cwd: root,
    env: { ...process.env, GITHUB_REPOSITORY: 'example/cli', PATH: `${bin}:${process.env.PATH}`, npm_config_offline: 'true', npm_config_cache: join(root, 'cache') },
    encoding: 'utf8',
  })
}

test('installs packed sibling packages together without workspace overrides', t => {
  const run = verifyDryRun(t, { '@release-kit-fixture/core': '1.2.3' })
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /Verified installation of 2 tarballs in a clean project/)
  assert.match(run.stdout, /2 would publish/)
})

test('a consumer install failure stops before attempting any publishes', t => {
  const run = verifyDryRun(t, { '@release-kit-fixture/absent': '1.2.3' })
  assert.notEqual(run.status, 0)
  assert.match(run.stderr, /ENOTCACHED/)
  assert.doesNotMatch(run.stdout, /would publish @release-kit-fixture/)
})

test('desktop builds validate the artifact glob before running the command', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'release-kit-desktop-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const build = fileURLToPath(new URL('../actions/publish-app/build.mjs', import.meta.url))
  const run = artifacts => spawnSync(process.execPath, [build], {
    cwd, encoding: 'utf8',
    env: { ...process.env, GITHUB_REPOSITORY: 'example/app', BUILD: 'printf built > app.zip', ARTIFACTS: artifacts },
  })
  const invalid = run('../*.zip')
  assert.notEqual(invalid.status, 0)
  assert.match(invalid.stderr, /app-artifacts/)
  const valid = run('*.zip')
  assert.equal(valid.status, 0, valid.stderr)
  assert.equal(readFileSync(join(cwd, 'app.zip'), 'utf8'), 'built')
})
