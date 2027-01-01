export const WORKFLOW = 'release.yml'
export const ENVIRONMENT = 'release'
export const NPM_TRUST_MIN = '11.15.0'

/** Compares two versions of the form 1.2.3 (a prerelease sorts before its release). */
export function compareVersions(a, b) {
  const parse = v => {
    const [core, pre = null] = String(v).split(/-(.*)/s)
    return { parts: core.split('.').map(n => Number.parseInt(n, 10) || 0), pre }
  }
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < Math.max(x.parts.length, y.parts.length); i++) {
    const d = (x.parts[i] ?? 0) - (y.parts[i] ?? 0)
    if (d) return Math.sign(d)
  }
  if (x.pre === y.pre) return 0
  if (x.pre === null) return 1
  if (y.pre === null) return -1
  return x.pre < y.pre ? -1 : 1
}

/** The static version in a pyproject.toml ([project] version = "..."), or null. */
export function pyprojectVersion(text) {
  const project = /^\[project\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] ?? ''
  return /^version\s*=\s*["']([^"']+)["']/m.exec(project)?.[1] ?? null
}

/** The name in a pyproject.toml ([project] name = "..."), or null. */
export function pyprojectName(text) {
  const project = /^\[project\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] ?? ''
  return /^name\s*=\s*["']([^"']+)["']/m.exec(project)?.[1] ?? null
}

/** The name in a gemspec (spec.name = "..."), or null. */
export const gemspecName = text => /\.name\s*=\s*["']([^"']+)["']/.exec(text)?.[1] ?? null
