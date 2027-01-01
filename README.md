# The Ember Workbench release kit

Each package of the Workbench tools publishes through OIDC trusted publishing. This kit gives
each tool repo the same release workflow and the same scripts. Until trust is set on a package,
an [optional token](#optional-npm-token-fallback) can publish it.

This repository is the source. Each Workbench repo vendors a copy at `scripts/release-kit/`
and defines its own `release-kit.json` at the root. Make shared changes here and then refresh
the consumer copies.

## When is a package done

A package is done when all four are true:

1. Trust is set. The registry names the consuming repository and the workflow `release.yml` as the
   trusted publisher.
2. The latest version came through OIDC. It has provenance (npm) or an attestation (PyPI,
   RubyGems.org).
3. No token can publish it. On npm, the package has "Require two-factor authentication and
   disallow tokens". On PyPI and RubyGems.org, no API token has a scope for it.
4. No token is stored. The repo and its environments have no `NPM_TOKEN`, `PYPI_TOKEN` or
   `RUBYGEMS_API_KEY` secret, and `bootstrap-publish.yml` is gone.

`audit.mjs` checks rule 2 and the files of rule 4. With a token that can read secrets, it also
checks the secrets. Rules 1 and 3 are not visible from outside: `npm trust list <package>` shows
the trust of a package. The audit reports `NPM_TOKEN` as a failure of rule 4.

## An app with no npm package

A repo with no public npm package, such as an Electron and PWA app, uses the `app` key and no
`npm` key:

```json
{
  "repo": "ember-workbench/kiln",
  "app": {
    "version": "app/package.json",
    "build": "pnpm package:desktop",
    "artifacts": "desktop/out/make/**/*",
    "os": ["macos-latest"]
  }
}
```

The `v*` tag must be on `main` and must be `v` and the `version` of `app.version`. Another tag
does not release. The `app` job builds on each `os`, attests each file, and attaches the files
to the GitHub release. The job runs in the `release` environment. The template gives no secret
to the build step: to sign the app, add the signing secrets to that environment and to the
template.

## When is an app done

An app is done when both are true:

1. Each file of the release has a build provenance attestation. Verify a file with
   `gh attestation verify <file> --repo <owner/name>`.
2. No token is stored. The only secrets are the signing secrets of the app, and they are in the
   protected `release` environment.

## The files

| File                    | What it does                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `release-kit.mjs`       | Writes `.github/workflows/release.yml` from the template. `--check` fails when the repo is not current. `--from` copies the kit. |
| `templates/release.yml` | The one release workflow: the version PR, the npm job, and the optional PyPI and RubyGems jobs.                            |
| `publish.mjs`           | Publishes each npm package that is not on the registry: `pnpm pack`, then `npm publish --provenance`. Stages it when npm requires a stage. |
| `publish-plan.mjs`      | The decisions of `publish.mjs`: the order, the preflight, and what to skip after a failure.                                |
| `unpublished.mjs`       | Keeps only the built sdists, wheels and gems that PyPI or RubyGems.org do not have.                                        |
| `trust.mjs`             | Sets trust on each npm package (dry run by default). Prints the PyPI and RubyGems.org forms. `--lockdown` disallows tokens.  |
| `claim.mjs`             | Claims a new npm name with a 0.0.0 stub from your laptop, then sets trust. It replaces `bootstrap-publish.yml`.            |
| `audit.mjs`             | Shows how the latest version of each package was published. `--check` fails when a package is not done.                    |
| `registry.mjs`          | The shared parts: `release-kit.json`, the packages of a repo, and the registry queries.                                    |

The tests and workflow fixtures live in `test/`. Run `npm test` from this repository.

## The settings: release-kit.json

```json
{
  "repo": "ember-workbench/ember-lattice",
  "node": "24.11.1",
  "npm": { "packages": "packages/*", "tag": "fixed", "legalFiles": ["LICENSE.md", "NOTICE"] },
  "pages": false,
  "prebuild": "(cd wasm/ironcalc-wasi && rustup toolchain install) && pnpm prepack:native",
  "pypi": [{ "dir": "python/lattice-grid", "name": "lattice-grid" }],
  "rubygems": [{ "dir": "ruby/lattice-grid", "name": "lattice-grid" }]
}
```

| Key              | Default        | Meaning                                                                                              |
| ---------------- | -------------- | ---------------------------------------------------------------------------------------------------- |
| `repo`           | (required)     | `owner/name` on GitHub. The trusted publishers name it.                                              |
| `node`           | `"24"`         | The Node version of the jobs.                                                                        |
| `npm`            | none           | The npm packages. A repo needs `npm`, `app` or both. With no `npm`, release.yml has no npm job.      |
| `npm.packages`   | (required)     | The folder of the npm packages, and `/*`. Each folder with a public `package.json` publishes.        |
| `npm.tag`        | `"fixed"`      | The `v*` tag must be the version of each public package. Only `fixed` is supported.                  |
| `npm.build`      | `"pnpm build"` | The build before the publish.                                                                        |
| `npm.legalFiles` | none           | The files that each tarball must have, such as the licence and the notices of ported code.           |
| `pages`          | `false`        | After the npm publish, start `pages.yml` on `main`. With no `npm`, it starts after the app job.      |
| `prebuild`       | none           | A command that runs before the PyPI and RubyGems builds, after `pnpm install`.                       |
| `pypi`           | none           | The Python packages: the folder with `pyproject.toml`, and the PyPI name.                            |
| `rubygems`       | none           | The gems: the folder, the gem name, and `gemspec` when the file is not `<name>.gemspec`.             |
| `app`            | none           | An app with files for the GitHub release, and no npm package. See "An app with no npm package".     |
| `app.version`    | (required)     | The `package.json` of the app. The `v*` tag must be `v` and its `version`.                           |
| `app.build`      | (required)     | The command that builds the app files, after `pnpm install`.                                         |
| `app.artifacts`  | (required)     | A glob of the files to attach to the GitHub release, such as `desktop/out/make/**/*`.               |
| `app.os`         | `["ubuntu-latest"]` | The runners of the app job. The job runs once on each.                                          |
| `rubygemsOwner`  | none           | The ID of the RubyGems.org account that owns a new gem. A new gem cannot publish without it.         |

The versions of the Python packages and the gems are not tied to the `v*` tag. A release builds
them, and publishes only a version that the registry does not have. With nothing new, the
publish job does not run.

## Adopt the kit in a repo

1. Write `release-kit.json` at the root.
2. Copy the kit and write the workflow:

   ```bash
   node /path/to/release-kit/release-kit.mjs --from /path/to/release-kit
   ```

   For a remote source, use the raw GitHub URL with a commit SHA or release tag in place
   of `REF`: `https://raw.githubusercontent.com/ember-workbench/release-kit/REF/`.
   `--from` without a source uses the standalone repository’s `main` branch.
3. Delete `.github/workflows/bootstrap-publish.yml`, `scripts/publish.mjs`,
   `scripts/publish-plan.mjs` and `scripts/publish-plan.test.mjs`.
4. Set the `release` script of `package.json` to `pnpm build && node scripts/release-kit/publish.mjs`.
5. Add `scripts/release-kit/` and `.github/workflows/release.yml` to `.prettierignore`, and
   `scripts/release-kit/**` to the lint ignores. A formatter that changes the copy makes the
   check fail.
6. Add a test that runs the check, for example `scripts/release-kit.test.mjs`:

   ```js
   import assert from 'node:assert/strict'
   import { test } from 'node:test'
   import { fileURLToPath } from 'node:url'
   import { check } from './release-kit/release-kit.mjs'

   test('the release kit is current', () => {
     assert.deepEqual(check(fileURLToPath(new URL('..', import.meta.url))), [])
   })
   ```

## Set trust (on your laptop)

`npm trust` needs npm 11.15.0 or later, your npm login and 2FA.

```bash
node scripts/release-kit/trust.mjs           # dry run: read the list
node scripts/release-kit/trust.mjs --yes     # set trust
```

The script skips each package whose latest version came through OIDC: trust is set on it. Use
`--all` to include them. The first call asks for 2FA. On the npm page, choose to skip 2FA for
the next 5 minutes. npm lets about 80 packages through one window, so the script waits 2 seconds
between calls. Use `--only a,b` to split a long list.

A new trust setting expires after 2 days if no publish uses it. So set trust at most 2 days before
you push the release tag. A package can have up to 10 trusted publishers. See them with
`npm trust list <package>`. Remove one with `npm trust revoke <package> --id <id>`.

For PyPI and RubyGems.org, the script prints the values to fill in on each site. A name that is
not published yet gets a pending publisher. The environment is `release`.

RubyGems.org creates a gem through a pending publisher only when the workflow names the account
that owns it. Put the ID of your account in `rubygemsOwner`, then run `release-kit.mjs`. The ID is
on the page of your pending trusted publishers. It is also in
`https://rubygems.org/api/v1/gems/<a gem of yours>/owners.json`. Use the ID, not the handle: a
handle can change. The key of the release still pushes the gems that exist.

## Claim a new npm name

npm cannot set trust before a package exists. Before the version PR that adds the package
merges, run:

```bash
node scripts/release-kit/claim.mjs @scope/name           # dry run
node scripts/release-kit/claim.mjs @scope/name --yes
```

The script publishes a 0.0.0 stub from your laptop with 2FA, sets trust, deprecates the stub, and
sets "Require 2FA and disallow tokens". The tag release then publishes the first real version
through OIDC. A new PyPI project or gem needs no stub: add a pending publisher, then release.

When the repo has an `NPM_TOKEN` secret, the tag release can publish a new name
with the token, and no stub is necessary. Set trust after that release.

## Lock down

After the release through OIDC, refuse each token publish on npm:

```bash
node scripts/release-kit/trust.mjs --lockdown          # dry run
node scripts/release-kit/trust.mjs --lockdown --yes    # npm access set mfa=publish <package>
```

Without `--all`, the script locks only the packages whose latest version came through OIDC.
After the lockdown, a token cannot rescue a broken release. Fix the workflow and rerun the tag
release. `publish.mjs` skips versions the registry already has. Revoke the fallback npm token
after all packages that use it are locked down.

On PyPI and RubyGems.org, revoke each API token with a scope for the packages. In GitHub, delete
each `NPM_TOKEN`, `PYPI_TOKEN` and `RUBYGEMS_API_KEY` secret, and the `npm-bootstrap`
environment.

## Optional npm token fallback

The npm job reads a consumer's optional `NPM_TOKEN` secret. npm tries OIDC first. A repository
administrator can manage the fallback secret separately while trusted publishing is configured.

## Audit

```bash
node scripts/release-kit/audit.mjs --check                       # in a consuming repo
node audit.mjs --family /path/to/family.json --local ~/dev        # in the kit repo
node audit.mjs --family /path/to/family.json --github --secrets --json audit.json
```

## Change the kit

1. Change the source and its tests in this repository.
2. Run `npm test`.
3. After merging, select a commit SHA or release tag for consumers to adopt.
4. In each adopting Workbench repo, run `node scripts/release-kit/release-kit.mjs --from "$KIT_SOURCE"`
   with `KIT_SOURCE` set to the pinned raw URL or a local checkout. Review and commit the new
   copy and generated workflow, then run `node scripts/release-kit/release-kit.mjs --check`.

Do not rename `release.yml`. Each trusted publisher names the file, so a rename breaks each
one at the same time. The check refuses a repo with no `release.yml`.

## Add a tool

Copy the kit to the repo, write `release-kit.json`, and claim each npm name. Add the tool to
the Workbench repo catalog and pass the catalog to `audit.mjs --family` to include it in fleet
audits. The audit uses the `ember-workbench` organization unless you pass `--owner`.

## License

The license is included here to travel with vendored copies of the kit.

```text
MIT License

Copyright (c) 2027 Ember Workbench

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
