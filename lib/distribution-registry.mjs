import { registryJson } from './registry.mjs'

const PYPI = 'https://pypi.org'
const RUBYGEMS = 'https://rubygems.org'

/** A Python name as the file names of its sdist and wheel spell it (PEP 427, PEP 625). */
export const pythonFileName = name => name.replace(/[-_.]+/g, '_').toLowerCase()

/**
 * The name and version of a built Python file (a wheel or an sdist), given the names that the
 * repo publishes. Null when the file belongs to none of them.
 */
export function parsePythonFile(file, names) {
  const lower = file.toLowerCase()
  for (const name of names) {
    for (const prefix of [`${pythonFileName(name)}-`, `${name.toLowerCase()}-`]) {
      if (!lower.startsWith(prefix)) continue
      const rest = file.slice(prefix.length)
      const version = rest.endsWith('.tar.gz')
        ? rest.slice(0, -'.tar.gz'.length)
        : rest.endsWith('.whl')
          ? rest.split('-')[0]
          : null
      if (version && /^\d/.test(version)) return { name, version }
    }
  }
  return null
}

/** The name and version of a built gem (name-1.2.3.gem), given the gem names of the repo. */
export function parseGemFile(file, names) {
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const match = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d[^-]*)\\.gem$`).exec(
      file,
    )
    if (match) return { name, version: match[1] }
  }
  return null
}

/**
 * What PyPI says about the latest version of a project:
 *   { exists: false }, or { exists, version, files, attested }.
 * `attested` is true when each file of the latest version has a PyPI provenance (a trusted
 * publisher uploaded it with an attestation).
 */
export async function pypiLatest(name, fetch) {
  const doc = await registryJson(fetch, `${PYPI}/pypi/${name}/json`)
  if (!doc) return { exists: false }
  const version = doc.info.version
  const files = (doc.urls ?? []).map(file => file.filename)
  let attested = files.length > 0
  for (const file of files) {
    const provenance = await registryJson(fetch, `${PYPI}/integrity/${name}/${version}/${file}/provenance`)
    if (!provenance?.attestation_bundles?.length) attested = false
  }
  return { exists: true, version, files, attested }
}

/** True when PyPI has this version of the project. */
export const pypiHas = async (name, version, fetch) =>
  (await registryJson(fetch, `${PYPI}/pypi/${name}/${version}/json`)) !== null

/**
 * What RubyGems.org says about the latest version of a gem:
 *   { exists: false }, or { exists, version, attested }.
 * `attested` is true when the version has a Sigstore attestation.
 */
export async function rubygemsLatest(name, fetch) {
  const doc = await registryJson(fetch, `${RUBYGEMS}/api/v1/gems/${name}.json`)
  if (!doc) return { exists: false }
  const version = doc.version
  const attestations = await registryJson(fetch, `${RUBYGEMS}/api/v1/attestations/${name}-${version}.json`)
  return { exists: true, version, attested: Array.isArray(attestations) && attestations.length > 0 }
}

/** True when RubyGems.org has this version of the gem. */
export const rubygemsHas = async (name, version, fetch) =>
  (await registryJson(fetch, `${RUBYGEMS}/api/v2/rubygems/${name}/versions/${version}.json`)) !== null
