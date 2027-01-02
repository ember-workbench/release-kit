import { execFileSync } from 'node:child_process'

import { workflowConfig } from '../../lib/config.mjs'

const root = process.cwd()

const { npm } = workflowConfig({ npm: true, 'npm-build': process.env.BUILD }, process.env.GITHUB_REPOSITORY)

execFileSync('bash', ['-e', '-o', 'pipefail', '-c', npm.build], { cwd: root, stdio: 'inherit' })
