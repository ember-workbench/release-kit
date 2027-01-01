import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { requirePyPIJob } from '../actions/release-control/index.mjs'
import { callerInputs, parseWorkflow, workflowConfig } from '../lib/config.mjs'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const definitions = parseWorkflow(read('.github/workflows/release.yml')).on.workflow_call.inputs
const defaults = Object.fromEntries(Object.entries(definitions).map(([key, input]) => [key, input.default]))

for (const file of ['release.yml', 'release-with-pypi.yml', 'release-app.yml']) {
  test(file + ' yields the same targets locally and with workflow defaults', () => {
    const text = read('examples/' + file)
    const inputs = callerInputs(text)
    for (const [name, value] of Object.entries(inputs)) {
      assert.equal(typeof value, definitions[name]?.type, name)
    }
    const local = workflowConfig(inputs, 'example/consumer')
    assert.deepEqual(workflowConfig({ ...defaults, ...inputs }, 'example/consumer'), local)
    const caller = parseWorkflow(text)
    assert.deepEqual(caller.on.workflow_run, { workflows: ['ci'], branches: ['main'], types: ['completed'] })
    const { jobs } = caller
    assert.equal(Boolean(jobs.pypi), Boolean(local.pypi.length))
    if (jobs.pypi) {
      requirePyPIJob(caller)
      assert.equal(jobs.pypi.steps[0].with.artifact, '${{ needs.release.outputs.pypi-artifact }}')
      assert.equal(jobs.pypi.environment, 'release')
      assert.equal(jobs.pypi.permissions['id-token'], 'write')
      assert.match(jobs.pypi.steps[0].uses, /actions\/publish-pypi@/)
      assert.equal(local.pypi[0].name, 'ledger-py-core')
    }
  })
}

test('Pages owns the release refresh and limits deployment permissions to the deploy job', () => {
  const release = parseWorkflow(read('.github/workflows/release.yml'))
  assert.ok(!release.jobs.pages)
  assert.ok(!definitions.pages)
  const caller = parseWorkflow(read('examples/pages.yml'))
  assert.deepEqual(caller.on.workflow_run.workflows, ['release'])
  assert.deepEqual(caller.on.push.branches, ['main'])
  assert.ok('workflow_dispatch' in caller.on)
  const pages = parseWorkflow(read('.github/workflows/pages.yml'))
  const { build, deploy } = pages.jobs
  assert.equal(build.permissions.pages, 'read')
  assert.equal(build.steps[0].with.ref, 'refs/heads/main')
  assert.equal(deploy.needs, 'build')
  assert.equal(deploy.permissions.pages, 'write')
  assert.equal(deploy.permissions['id-token'], 'write')
  assert.equal(deploy.environment.name, 'github-pages')
  assert.equal(deploy.steps.find(step => step.id === 'retry').if, "steps.deployment.outcome == 'failure'")
})

test('the classifier, release gate and build jobs have read-only access', () => {
  const changes = parseWorkflow(read('.github/workflows/changes.yml'))
  const release = parseWorkflow(read('.github/workflows/release.yml'))
  const build = parseWorkflow(read('.github/workflows/build-distributions.yml'))
  assert.deepEqual(changes.permissions, { contents: 'read' })
  assert.deepEqual(build.permissions, { contents: 'read' })
  assert.deepEqual(release.permissions, {})
  for (const name of ['gate', 'version-pr', 'tag', 'rubygems-build', 'pypi-build']) {
    const permissions = release.jobs[name].permissions
    assert.equal(permissions.contents, 'read')
    assert.ok(Object.values(permissions).every(scope => scope === 'read'), name)
  }
  assert.equal(release.jobs.app.permissions.attestations, 'write')
  assert.equal(release.jobs.npm.permissions.attestations, undefined)
  assert.equal(release.jobs.rubygems.permissions.contents, 'read')
})
