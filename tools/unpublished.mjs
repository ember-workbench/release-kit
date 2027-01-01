#!/usr/bin/env node
// Check the built files against a consumer's release workflow and remove already published versions.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { findRoot, readConfig } from '../lib/config.mjs'
import { keepUnpublished, REGISTRIES } from '../lib/distributions.mjs'

export { plan } from '../lib/distributions.mjs'

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [registry, dir] = process.argv.slice(2)
  if (!Object.hasOwn(REGISTRIES, registry) || !dir) {
    console.error('usage: unpublished.mjs <pypi | rubygems> <folder of built files>')
    process.exit(2)
  }
  const root = findRoot(process.cwd())
  if (!root) {
    console.error('unpublished: no release workflow in this folder or above it')
    process.exit(2)
  }
  const names = readConfig(root)[registry].map(entry => entry.name)
  await keepUnpublished({ registry, dir, names })
}
