import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { requireUploadJobs } from '../actions/release-control/index.mjs'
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
    requireUploadJobs(caller, local)
    for (const registry of ['pypi', 'rubygems']) {
      const job = jobs[registry]
      assert.equal(Boolean(job), Boolean(local[registry].length))
      if (!job) continue
      const artifact = `needs.release.outputs.${registry}-artifact`
      assert.equal(job.if, "${{ !cancelled() && " + artifact + " != '' }}")
      assert.equal(job.environment, 'release')
      assert.deepEqual(job.permissions, { 'id-token': 'write' })
      const [step] = job.steps
      assert.equal(step.uses, `ember-workbench/release-kit/actions/publish-${registry}@RELEASE_KIT_SHA`)
      assert.equal(step.with.artifact, '${{ ' + artifact + ' }}')
      if (registry === 'rubygems') assert.equal(step.with.owner, '${{ needs.release.outputs.rubygems-owner }}')
    }
    if (jobs.pypi) assert.equal(local.pypi[0].name, 'ledger-py-core')
  })
}

test('Pages defaults to one commit and forwards an explicit zero for full history', () => {
  const pages = parseWorkflow(read('.github/workflows/pages.yml'))
  const depth = pages.on.workflow_call.inputs['fetch-depth']
  assert.equal(depth?.type, 'number')
  assert.equal(depth.default, 1)
  const checkout = pages.jobs.build.steps.find(step => step.uses?.startsWith('actions/checkout@'))
  assert.equal(checkout.with['fetch-depth'], '${{ inputs.fetch-depth }}')
})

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

test('CI runs product jobs directly and skips only the local Changesets branch on PRs', () => {
  const ci = parseWorkflow(read('examples/ci.yml'))
  assert.equal(ci.name, 'ci')
  assert.deepEqual(ci.on, { pull_request: null, push: { branches: ['main'] } })
  assert.deepEqual(ci.concurrency, {
    group: "ci-${{ github.event_name == 'pull_request' && github.ref || github.run_id }}",
    'cancel-in-progress': true,
  })
  assert.deepEqual(Object.keys(ci.jobs), ['unit'])
  assert.ok(ci.jobs.unit.steps.some(step => step.run === 'pnpm test'))
  assert.equal(ci.jobs.unit.if,
    "github.head_ref != 'changeset-release/main' || github.event.pull_request.head.repo.full_name != github.repository")
})

test('the release gate and build jobs have read-only access', () => {
  const release = parseWorkflow(read('.github/workflows/release.yml'))
  const build = parseWorkflow(read('.github/workflows/build-distributions.yml'))
  assert.deepEqual(build.permissions, { contents: 'read' })
  assert.deepEqual(release.permissions, {})
  for (const name of ['gate', 'version-pr', 'tag', 'rubygems-build', 'pypi-build']) {
    const permissions = release.jobs[name].permissions
    assert.equal(permissions.contents, 'read')
    assert.ok(Object.values(permissions).every(scope => scope === 'read'), name)
  }
  assert.equal(release.jobs.app.permissions.attestations, 'write')
  assert.equal(release.jobs.npm.permissions.attestations, undefined)
  assert.equal(release.jobs.rubygems, undefined)
})

test('the caller receives the gem artifact and owner for the shared publishing action', () => {
  const release = parseWorkflow(read('.github/workflows/release.yml'))
  const outputs = release.on.workflow_call.outputs
  assert.equal(outputs['rubygems-artifact'].value, '${{ jobs.rubygems-build.outputs.artifact }}')
  assert.equal(outputs['rubygems-owner'].value, '${{ jobs.gate.outputs.rubygems-owner }}')
  assert.equal(release.jobs.gate.outputs['rubygems-owner'], '${{ inputs.rubygems-owner }}')
  const action = parseWorkflow(read('actions/publish-rubygems/action.yml'))
  assert.equal(action.inputs.artifact.required, true)
  const [download, ruby, credentials] = action.runs.steps
  assert.match(download.uses, /^actions\/download-artifact@/)
  assert.deepEqual(download.with, { name: '${{ inputs.artifact }}', path: 'dist/gems' })
  assert.match(ruby.uses, /^ruby\/setup-ruby@/)
  assert.equal(credentials.with.owner, '${{ inputs.owner }}')
})
