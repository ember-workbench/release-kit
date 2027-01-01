import { execFileSync } from 'node:child_process'
import { copyFileSync, constants, rmSync } from 'node:fs'
import { basename, join } from 'node:path'

import { keepUnpublished, prepareDistributions } from '../../lib/distributions.mjs'
import { parseGemFile } from '../../lib/distribution-registry.mjs'

const registry = 'rubygems'
const { root, targets, dir } = prepareDistributions(registry)
const temporaryGem = join(dir, 'build.gem')
for (const target of targets) {
  const cwd = join(root, target.dir)
  execFileSync('gem', ['build', target.gemspec, '--output', temporaryGem], { cwd, stdio: 'inherit' })
  const fullName = execFileSync('ruby', [
    '-rrubygems/package', '-e', 'puts Gem::Package.new(ARGV.fetch(0)).spec.full_name', temporaryGem,
  ], { encoding: 'utf8' }).trim()
  const file = fullName + '.gem'
  if (basename(file) !== file || !parseGemFile(file, [target.name])) {
    throw new Error(`Gemspec ${target.gemspec} built unexpected package ${file}`)
  }
  copyFileSync(temporaryGem, join(dir, file), constants.COPYFILE_EXCL)
  rmSync(temporaryGem)
}

await keepUnpublished({ registry, dir, names: targets.map(target => target.name) })
