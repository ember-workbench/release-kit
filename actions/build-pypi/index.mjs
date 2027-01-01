import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

import { keepUnpublished, prepareDistributions } from '../../lib/distributions.mjs'

const registry = 'pypi'
const { root, targets, dir } = prepareDistributions(registry)
for (const target of targets) {
  execFileSync('python', ['-m', 'build', '--outdir', dir, join(root, target.dir)], { cwd: root, stdio: 'inherit' })
}

await keepUnpublished({ registry, dir, names: targets.map(target => target.name) })
