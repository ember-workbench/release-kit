// Registry requests shared by the npm Action and the maintainer tools.
export const NPM = 'https://registry.npmjs.org'

export const registryJson = async (fetch, url) => {
  const res = await fetch(url, { headers: { accept: 'application/json' } })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${url} returned ${res.status}`)
  return res.json()
}

const encodeNpm = name => name.replace('/', '%2f')

/**
 * What npm says about the latest version of a package:
 *   { exists: false } for a name that was never published, or
 *   { exists, version, versions, oidc, provenance, stub, publisher }.
 * `oidc` is true when the latest version came through trusted publishing.
 */
export async function npmLatest(name, fetch) {
  const doc = await registryJson(fetch, `${NPM}/${encodeNpm(name)}`)
  if (!doc || !doc.versions) return { exists: false }
  const version = doc['dist-tags']?.latest
  const manifest = doc.versions[version] ?? {}
  const user = manifest._npmUser ?? {}
  return {
    exists: true,
    version,
    versions: Object.keys(doc.versions),
    oidc: Boolean(user.trustedPublisher),
    provenance: Boolean(manifest.dist?.attestations?.provenance),
    // A deprecated 0.0.0 is the stub of claim.mjs: the name waits for its first real release.
    stub: version === '0.0.0' && Boolean(manifest.deprecated),
    publisher: user.trustedPublisher ? `oidc:${user.trustedPublisher.id}` : (user.name ?? 'unknown'),
  }
}

/** The versions of an npm package on the registry (empty for a name that was never published). */
export async function npmVersions(name, fetch) {
  const doc = await registryJson(fetch, `${NPM}/${encodeNpm(name)}`)
  return Object.keys(doc?.versions ?? {})
}
