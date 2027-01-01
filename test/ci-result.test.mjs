import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parseWorkflow } from '../lib/config.mjs'

const load = name => parseWorkflow(readFileSync(new URL('../examples/' + name, import.meta.url), 'utf8'))

test('CI has one decision and the local product workflow has no release dependency', () => {
  const { changes, tests, result } = load('ci.yml').jobs
  assert.match(changes.uses, /workflows\/changes.yml@/)
  assert.equal(tests.needs, 'changes')
  assert.equal(tests.if, "needs.changes.outputs.run-tests == 'true'")
  assert.equal(tests.uses, './.github/workflows/tests.yml')
  assert.deepEqual(Object.keys(load('tests.yml').on), ['workflow_call'])
  assert.deepEqual(result.needs, ['changes', 'tests'])
  assert.equal(result.if, 'always()')
})

test('CI result accepts only successful tests or a verified skip', () => {
  const [step] = load('ci.yml').jobs.result.steps
  for (const decision of ['success', 'failure', 'cancelled', 'skipped']) {
    for (const run of ['true', 'false', '']) {
      for (const result of ['success', 'failure', 'cancelled', 'skipped']) {
        const { status } = spawnSync('bash', ['-e', '-c', step.run], {
          env: { CHANGES: decision, RUN_TESTS: run, TESTS: result },
        })
        const valid = decision === 'success' && ((run === 'true' && result === 'success') ||
          (run === 'false' && result === 'skipped'))
        assert.equal(status === 0, valid, [decision, run, result].join('/'))
      }
    }
  }
})
