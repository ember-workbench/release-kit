import { execFileSync } from 'node:child_process'

import { workflowConfig } from '../../lib/config.mjs'

const root = process.cwd()

const { app } = workflowConfig({
  app: true, 'app-build': process.env.BUILD, 'app-artifacts': process.env.ARTIFACTS,
}, process.env.GITHUB_REPOSITORY)

execFileSync('bash', ['-e', '-o', 'pipefail', '-c', app.build], { cwd: root, stdio: 'inherit' })
