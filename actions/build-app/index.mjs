import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'

import { readConfig } from '../../lib/config.mjs'

const root = process.cwd()

const { app } = readConfig(root)
if (!app) throw new Error('No app is configured in workflow inputs')

execFileSync('bash', ['-e', '-o', 'pipefail', '-c', app.build], { cwd: root, stdio: 'inherit' })
appendFileSync(process.env.GITHUB_OUTPUT, `artifacts=${app.artifacts}\n`)
