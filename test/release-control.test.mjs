import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { mergedVersionPR, createVersionTag, requireUploadJobs, verifyMainCI } from '../actions/release-control/index.mjs'

const repo = 'ember-workbench/skillsaw'
const sha = 'a'.repeat(40)
const other = 'b'.repeat(40)
const run = (overrides = {}) => ({
  head_sha: sha, head_branch: 'main', head_repository: { full_name: repo }, event: 'push',
  status: 'completed', conclusion: 'success', run_number: 1, run_attempt: 1, ...overrides,
})

test('only ci.yml on the exact main push can authorize release', async () => {
  const calls = []
  const request = async path => {
    calls.push(path)
    return { workflow_runs: [run({ head_sha: other })] }
  }
  assert.equal(await verifyMainCI(request, { repo, sha }), 'ci.yml: no run for this main push')
  assert.deepEqual(calls, [`/repos/${repo}/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=100`])
})

test('a previous green run cannot authorize a rerun or a PR run', async () => {
  const runs = [run(), run({ run_number: 2, status: 'in_progress', conclusion: null }),
    run({ run_number: 3, event: 'pull_request' }), run({ run_number: 4, head_branch: 'topic' }),
    run({ run_number: 5, head_repository: { full_name: 'someone/skillsaw' } })]
  const request = async () => ({ workflow_runs: runs })
  assert.deepEqual(await verifyMainCI(request, { repo, sha }), 'ci.yml: in_progress')
  runs[1] = run({ run_number: 2, run_attempt: 2, conclusion: 'cancelled' })
  assert.deepEqual(await verifyMainCI(request, { repo, sha }), 'ci.yml: cancelled')
  runs[1] = run({ run_number: 2, run_attempt: 3 })
  assert.deepEqual(await verifyMainCI(request, { repo, sha }), null)
})

test('tag candidates require an exact merge of a same-repo bot PR', async () => {
  const bot = 'release[bot]'
  const pr = {
    user: { login: bot, type: 'Bot' },
    number: 7, merge_commit_sha: sha, merged_at: '2027-01-01',
    base: { ref: 'main', repo: { full_name: repo } }, head: { ref: 'changeset-release/main', repo: { full_name: repo } },
  }
  assert.equal(await mergedVersionPR(async () => [pr], { repo, sha }), pr)
  for (const invalid of [
    { ...pr, user: { login: 'person' } }, { ...pr, user: { login: bot, type: 'User' } },
    { ...pr, merge_commit_sha: other }, { ...pr, merged_at: null },
    { ...pr, head: { ...pr.head, repo: { full_name: 'someone/skillsaw' } } },
    { ...pr, head: { ...pr.head, ref: 'feature' } },
  ]) assert.equal(await mergedVersionPR(async () => [invalid], { repo, sha }), null)
})

test('creates a tag once and rejects an existing tag on another commit', async () => {
  let ref
  const writes = []
  const request = async (path, options = {}) => {
    if (options.method === 'POST') {
      writes.push(options.body)
      ref = { object: { type: 'commit', sha: options.body.sha } }
      return ref
    }
    return ref ?? null
  }
  assert.equal(await createVersionTag(request, { repo, sha, version: '1.2.3' }), true)
  assert.equal(await createVersionTag(request, { repo, sha, version: '1.2.3' }), false)
  await assert.rejects(createVersionTag(request, { repo, sha: other, version: '1.2.3' }), /already points/)
  assert.deepEqual(writes, [{ ref: 'refs/tags/v1.2.3', sha }])
})

test('reuses annotated tags by commit and handles simultaneous tag creation', async () => {
  const annotated = { object: { type: 'tag', sha: other } }
  const request = async path => path.endsWith(`/git/tags/${other}`) ? { object: { type: 'commit', sha } } : annotated
  assert.equal(await createVersionTag(request, { repo, sha, version: '1.2.3' }), false)

  let created = false
  const racingRequest = async (_path, options = {}) => {
    if (options.method === 'POST') {
      created = true
      throw Object.assign(new Error('reference already exists'), { status: 422 })
    }
    return created ? { object: { type: 'commit', sha } } : null
  }
  assert.equal(await createVersionTag(racingRequest, { repo, sha, version: '1.2.3' }), false)
})

test('the Action lets an unvendored tagged checkout proceed only when its main CI is green', t => {
  const root = mkdtempSync(join(tmpdir(), 'release-control-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  git('init', '-b', 'main')
  mkdirSync(join(root, 'packages', 'cli'), { recursive: true })
  writeFileSync(join(root, 'packages', 'cli', 'package.json'), '{"name":"fixture-cli","version":"1.2.3"}')
  mkdirSync(join(root, '.github/workflows'), { recursive: true })
  // Unrelated workflow files must never be parsed by the release gate.
  writeFileSync(join(root, '.github/workflows/unrelated.yml'), 'invalid: [')
  git('add', '.')
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Fixture')
  writeFileSync(join(root, 'packages/cli/package.json'), '{"name":"fixture-cli","version":"1.2.4"}')
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '-am', 'Version')
  const commit = git('rev-parse', 'HEAD')
  git('update-ref', 'refs/remotes/origin/main', commit)
  const mock = join(root, 'github.mjs')
  writeFileSync(mock, `globalThis.fetch = async (url, options) => {
    if (String(url).endsWith('/pulls?per_page=100')) return Response.json([{
      user: { type: 'Bot', login: 'versioner[bot]' }, number: 42, merge_commit_sha: '${commit}', merged_at: '2027-01-01',
      base: { ref: 'main', repo: { full_name: '${repo}' } }, head: { ref: 'changeset-release/main', repo: { full_name: '${repo}' } }
    }])
    if (url.endsWith('/git/ref/tags/v1.2.4')) return new Response(null, { status: 404 })
    if (url.endsWith('/git/refs') && options.method === 'POST') {
      console.log('Created tag')
      return Response.json({})
    }
    if (!String(url).includes('/actions/workflows/ci.yml/runs?')) throw new Error('Unexpected GitHub request')
    const run = ${JSON.stringify(run({ head_sha: commit }))}
    run.conclusion = process.env.FIXTURE_CONCLUSION
    return Response.json({ workflow_runs: [run] })
  }\n`)
  const output = join(root, 'output')
  const action = fileURLToPath(new URL('../actions/release-control/index.mjs', import.meta.url))
  const execute = (conclusion, tag = 'v1.2.4', event = 'push', extra = {}) => {
    writeFileSync(output, '')
    return spawnSync(process.execPath, ['--import', mock, action], {
      cwd: root,
      env: { ...process.env, GITHUB_REPOSITORY: repo, GITHUB_API_URL: 'https://api.github.com', GITHUB_EVENT_NAME: event,
        RELEASE_INPUTS: JSON.stringify({ npm: true }), GITHUB_REF_NAME: tag, GITHUB_OUTPUT: output, INPUT_OPERATION: 'check', INPUT_TOKEN: 'fixture',
        FIXTURE_CONCLUSION: conclusion, ...extra },
      encoding: 'utf8',
    })
  }
  const passing = execute('success')
  assert.equal(passing.status, 0, passing.stderr)
  const outputs = Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map(line => line.split('=')))
  assert.deepEqual(outputs, { sha: commit, ready: 'true' })
  const pypi = { RELEASE_INPUTS: JSON.stringify({ npm: true, pypi: 'python/cli fixture-cli' }) }
  writeFileSync(join(root, '.github/workflows/release.yml'), 'jobs: { release: {} }')
  const missing = execute('success', 'v1.2.4', 'push', pypi)
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /pypi upload job/)
  writeFileSync(join(root, '.github/workflows/release.yml'), 'jobs: { release: {}, pypi: { needs: release } }')
  assert.equal(execute('success', 'v1.2.4', 'push', pypi).status, 0)
  const pending = execute('cancelled')
  assert.equal(pending.status, 1)
  assert.match(pending.stderr, /ci.yml: cancelled/)
  assert.equal(readFileSync(output, 'utf8'), '')
  const mismatch = execute('success', 'v1.2.5')
  assert.equal(mismatch.status, 1)
  assert.match(mismatch.stderr, /does not match the release version/)

  assert.equal(execute('success', 'main', 'workflow_run').status, 0)
  assert.match(readFileSync(output, 'utf8'), /^pending-changesets=false$/m)
  assert.match(readFileSync(output, 'utf8'), /^version-pr=42$/m)
  const autoTag = (slug, verified = commit) => execute('success', 'main', 'workflow_run', {
    INPUT_OPERATION: 'tag', INPUT_SHA: verified, 'INPUT_TAG-TOKEN': 'write', 'INPUT_APP-SLUG': slug,
  })
  const wrongCommit = autoTag('versioner', other)
  assert.equal(wrongCommit.status, 1)
  assert.match(wrongCommit.stderr, /must match the verified main run/)
  assert.doesNotMatch(wrongCommit.stdout, /Created tag/)
  for (const slug of ['', 'other']) {
    const denied = autoTag(slug)
    assert.equal(denied.status, 1)
    assert.match(denied.stderr, /authenticated release App/)
    assert.doesNotMatch(denied.stdout, /Created tag/)
  }
  const tagged = autoTag('versioner')
  assert.equal(tagged.status, 0, tagged.stderr)
  assert.match(tagged.stdout, /Created tag/)
  mkdirSync(join(root, '.changeset'))
  writeFileSync(join(root, '.changeset', 'pending.md'), 'Pending version bump\n')
  assert.equal(execute('success', 'main', 'workflow_run').status, 0)
  assert.match(readFileSync(output, 'utf8'), /^pending-changesets=true$/m)
  const newer = git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false',
    'commit-tree', 'HEAD^{tree}', '-p', commit, '-m', 'Newer main')
  git('update-ref', 'refs/remotes/origin/main', newer)
  assert.equal(execute('success', 'main', 'workflow_run').status, 0)
  assert.match(readFileSync(output, 'utf8'), /^pending-changesets=false$/m)
  assert.equal(execute('success').status, 0, 'an older green tag may still be retried')
  git('update-ref', 'refs/remotes/origin/main', commit + '^')
  assert.equal(execute('success').status, 1, 'a tag outside main cannot publish')
  assert.equal(readFileSync(output, 'utf8'), '')
})

for (const registry of ['pypi', 'rubygems']) {
  test(`${registry} uploads need the release job and can use custom steps`, () => {
    const config = { pypi: [], rubygems: [], [registry]: [{}] }
    const check = jobs => requireUploadJobs({ jobs }, config)
    const release = {}
    assert.throws(() => check({ release }), /upload job/)
    assert.throws(() => check({ release, [registry]: { needs: 'other' } }), /needs: release/)
    assert.throws(() => check({ [registry]: { needs: 'release' } }), /upload job/)
    for (const needs of ['release', ['release', 'review']]) {
      check({ release, [registry]: { needs, steps: [{ run: 'custom-upload' }] } })
    }
  })
}
