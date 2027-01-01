import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { findRoot, readConfig } from './config.mjs'
import { parseGemFile, parsePythonFile, pypiHas, rubygemsHas } from './distribution-registry.mjs'

export const REGISTRIES = {
  pypi: { label: 'PyPI', parse: parsePythonFile, has: pypiHas },
  rubygems: { label: 'RubyGems.org', parse: parseGemFile, has: rubygemsHas },
}

/**
 * Sorts the files of `dir` into new ones and published ones. Returns
 * { keep: [file], drop: [file], unknown: [file], lines: [string] }.
 */
export async function plan({ registry, files, names, fetch }) {
  const { label, parse, has } = REGISTRIES[registry]
  const result = { keep: [], drop: [], unknown: [], lines: [] }
  const known = new Map()
  for (const file of files.sort()) {
    if (registry === 'rubygems' && !file.endsWith('.gem')) continue
    const parsed = parse(file, names)
    if (!parsed) {
      result.unknown.push(file)
      result.lines.push(`  ✗ ${file}: no name in the release workflow`)
      continue
    }
    const id = `${parsed.name}@${parsed.version}`
    if (!known.has(id)) known.set(id, await has(parsed.name, parsed.version, fetch))
    if (known.get(id)) {
      result.drop.push(file)
      result.lines.push(`  = ${file}: ${label} has ${id}`)
    } else {
      result.keep.push(file)
      result.lines.push(`  + ${file}: new`)
    }
  }
  return result
}

export async function keepUnpublished({ registry, dir, names, fetch = globalThis.fetch }) {
  const result = await plan({ registry, files: readdirSync(dir), names, fetch })
  for (const line of result.lines) console.log(line)
  if (result.unknown.length) throw new Error('Some distributions did not match the release configuration')
  for (const file of result.drop) rmSync(join(dir, file))
  const publish = result.keep.length > 0
  console.log(publish ? `${result.keep.length} new file(s) to publish` : 'nothing new to publish')
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `publish=${publish}\npath=${dir}\n`)
  }
}

export function prepareDistributions(registry) {
  const root = process.env.RELEASE_INPUTS ? process.cwd() : findRoot(process.cwd())
  if (!root) throw new Error('the release workflow is required in the consumer repository')
  const config = readConfig(root)
  const targets = config[registry]
  if (!targets.length) throw new Error(`No ${registry} targets configured in the release workflow`)
  if (config.prebuild) {
    execFileSync('bash', ['-e', '-o', 'pipefail', '-c', config.prebuild], { cwd: root, stdio: 'inherit' })
  }
  const dir = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), `${registry}-release-`))
  return { root, targets, dir }
}
