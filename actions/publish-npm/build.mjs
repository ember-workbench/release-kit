import { execFileSync } from 'node:child_process'

import { readConfig } from '../../lib/config.mjs'

const root = process.cwd()

const { npm } = readConfig(root)
if (!npm) throw new Error('workflow inputs need an npm configuration for the npm workflow')

execFileSync('bash', ['-e', '-o', 'pipefail', '-c', npm.build], { cwd: root, stdio: 'inherit' })
