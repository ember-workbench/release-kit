import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { callerInputs, parseWorkflow, versionSources, workflowConfig } from '../lib/config.mjs'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const definitions = parseWorkflow(read('.github/workflows/release.yml')).on.workflow_call.inputs
test('release only coordinates versioning and tag authorization', () => {
  const release = parseWorkflow(read('.github/workflows/release.yml'))
  assert.deepEqual(Object.keys(release.jobs), ['gate', 'version-pr', 'tag'])
  const prepare = release.jobs['version-pr']
  assert.match(prepare.if, /github.event_name == 'push' && github.ref == 'refs\/heads\/main'/)
  assert.equal(prepare.steps.at(-1).with['pr-draft'], 'create')
  assert.match(release.jobs.tag.if, /needs.gate.outputs.ready == 'true'/)
  assert.deepEqual(Object.keys(release.on.workflow_call.outputs), ['publish', 'sha', 'version'])
  assert.deepEqual(Object.keys(definitions).sort(), ['automatic-tags', 'node-version', 'version-files'])
  for (const job of Object.values(release.jobs)) {
    assert.ok(Object.values(job.permissions).every(scope => scope === 'read'))
  }
})

for (const file of ['release.yml', 'release-with-pypi.yml', 'release-app.yml']) {
  test(file + ' only publishes the verified tag through consumer jobs', () => {
    const text = read('examples/' + file)
    const { jobs, on, concurrency } = parseWorkflow(text)
    assert.deepEqual(on.workflow_run, { workflows: ['ci'], branches: ['main'], types: ['completed'] })
    assert.deepEqual(on.push, { branches: ['main'], tags: ['v*'] })
    assert.match(concurrency.group, /github.ref_type == 'tag'/)
    assert.equal(concurrency['cancel-in-progress'], false)
    assert.equal(jobs.release.permissions['id-token'], undefined)
    for (const [key, value] of Object.entries(jobs.release.with)) assert.equal(typeof value, definitions[key]?.type)
    const local = workflowConfig(callerInputs(text), 'example/consumer')
    const sources = versionSources(jobs.release.with['version-files'])
    assert.equal(local.npm?.packagesDir, sources.npm?.packagesDir)
    assert.equal(local.app?.version, sources.app?.version)
    const target = file === 'release-app.yml' ? 'app' : 'npm'
    assert.equal(jobs[target].permissions['id-token'], 'write')
    assert.equal(jobs[target].permissions.contents, 'write')
    assert.equal(jobs[target].permissions.attestations, target === 'app' ? 'write' : undefined)
    for (const job of Object.values(jobs).filter(job => job.needs === 'release')) {
      assert.equal(job.if, "needs.release.outputs.publish == 'true'")
      assert.equal((job.with || job.steps[0].with).sha, '${{ needs.release.outputs.sha }}')
    }
    for (const registry of ['pypi', 'rubygems']) {
      const job = jobs[registry]
      assert.equal(Boolean(job), Boolean(local[registry].length))
      if (!job) continue
      assert.equal(job.needs, registry + '-build')
      const build = jobs[job.needs]
      assert.equal(build.needs, 'release')
      assert.deepEqual(build.permissions, { contents: 'read' })
      assert.equal(build.with.registry, registry)
      assert.equal(job.if, "needs." + job.needs + ".outputs.artifact != ''")
      assert.equal(job.environment, 'release')
      assert.deepEqual(job.permissions, { 'id-token': 'write' })
      assert.equal(job.steps[0].with.artifact, '${{ needs.' + job.needs + '.outputs.artifact }}')
    }
    if (file === 'release-with-pypi.yml') {
      assert.equal(local.pypi[0].name, 'ledger-py-core')
      assert.equal(local.rubygems[0].name, 'ledger-rails')
      assert.equal(local.rubygemsOwner, '257293')
    }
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

test('Pages callers can disable the default pnpm cache', () => {
  const pages = parseWorkflow(read('.github/workflows/pages.yml'))
  const setup = pages.jobs.build.steps.find(step => step.uses?.startsWith('actions/setup-node@'))
  assert.equal(setup.with['package-manager-cache'], false)
  const cache = pages.on.workflow_call.inputs.cache
  assert.equal(cache.type, 'boolean')
  assert.equal(cache.default, true)
  assert.equal(setup.with.cache, "${{ inputs.cache && 'pnpm' || '' }}")
})

test('Pages can verify a guide page after deployment', () => {
  const pages = parseWorkflow(read('.github/workflows/pages.yml'))
  assert.equal(pages.on.workflow_call.inputs['verify-path'].default, '')
  const verify = pages.jobs.deploy.steps.at(-1)
  assert.equal(verify.if, "inputs.verify || inputs['verify-path'] != ''")
  assert.ok(verify.env.URL.includes("page_url }}${{ inputs['verify-path'] }}"))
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

test('CI runs product jobs directly and skips only local draft version PRs', () => {
  const ci = parseWorkflow(read('examples/ci.yml'))
  assert.equal(ci.name, 'ci')
  assert.deepEqual(ci.on, { pull_request: { types: ['opened', 'synchronize', 'reopened', 'ready_for_review'] }, push: { branches: ['main'] } })
  assert.deepEqual(ci.concurrency, {
    group: "ci-${{ github.event_name == 'pull_request' && github.ref || github.run_id }}",
    'cancel-in-progress': true,
  })
  assert.deepEqual(Object.keys(ci.jobs), ['unit'])
  assert.ok(ci.jobs.unit.steps.some(step => step.run === 'pnpm test'))
  assert.equal(ci.jobs.unit.if,
    "github.event.pull_request.draft != true || github.head_ref != 'changeset-release/main' || github.event.pull_request.head.repo.full_name != github.repository")
})

test('the RubyGems action downloads the artifact and configures the owner', () => {
  const action = parseWorkflow(read('actions/publish-rubygems/action.yml'))
  assert.equal(action.inputs.artifact.required, true)
  const [download, ruby, credentials] = action.runs.steps
  assert.match(download.uses, /^actions\/download-artifact@/)
  assert.deepEqual(download.with, { name: '${{ inputs.artifact }}', path: 'dist/gems' })
  assert.match(ruby.uses, /^ruby\/setup-ruby@/)
  assert.equal(credentials.with.owner, '${{ inputs.owner }}')
})

test('each publisher consumes the exact commit or the artifact from its own read-only build', () => {
  const build = parseWorkflow(read('.github/workflows/build-distributions.yml'))
  assert.deepEqual(build.permissions, { contents: 'read' })
  assert.equal(build.jobs.build.env.DISTRIBUTION_PACKAGES, '${{ inputs.packages }}')
  for (const target of ['npm', 'app', 'pypi', 'rubygems']) {
    const action = parseWorkflow(read('actions/publish-' + target + '/action.yml'))
    const { steps } = action.runs
    const upload = target === 'pypi' || target === 'rubygems'
    assert.equal(action.inputs[upload ? 'artifact' : 'sha'].required, true)
    if (upload) assert.equal(steps[0].with.name, '${{ inputs.artifact }}')
    const checkout = (upload ? build.jobs.build.steps : steps).find(step => step.uses?.startsWith('actions/checkout@'))
    assert.equal(checkout.with.ref, '${{ inputs.sha }}')
    assert.equal(checkout.with['persist-credentials'], false)
  }
})
