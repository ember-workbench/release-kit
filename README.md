# Ember Workbench release kit

The kit provides reusable workflows for GitHub Actions.
Each consumer repository controls its tests and selects its release targets in `.github/workflows/release.yml`.
GitHub Pages uses a separate workflow.

[Glossary](GLOSSARY.md) · [Release notes](CHANGELOG.md)

## Choose what to adopt

| Goal | Files in the consumer repository |
| --- | --- |
| Check version PRs | [ci.yml](examples/ci.yml) and, for multiple jobs, [tests.yml](examples/tests.yml) |
| Publish releases | [release.yml](examples/release.yml) and an existing `ci.yml` |
| Deploy a site | [pages.yml](examples/pages.yml) and a site build command |

The release workflow uses the results of CI. The [version PR check](#ci-and-the-version-pr) is optional.
Pages can run independently of CI and releases.

The kit requires GitHub.com. Each caller needs the full commit SHA of a revision in `ember-workbench/release-kit`.
The reusable workflows use `job.workflow_sha` to load the kit's Actions from that revision.

## Set up releases

### Before you start

- A pnpm workspace with a `packageManager` field and a lockfile in Git.
- A `main` branch and a Changesets configuration for `pnpm changeset version`.
- A GitHub App with write access to **Contents** and **Pull requests**.
- A release target of `npm`, `app` or both. PyPI and RubyGems are optional additional targets.

The [npm](examples/release.yml) and [multi-registry](examples/release-with-pypi.yml) examples enable automatic tagging.
The [desktop app example](examples/release-app.yml) uses manual tags.

### Configure the consumer repository

1. Install the release App in the consumer repository.
2. Set the repository or organization variable `RELEASE_APP_CLIENT_ID` to the App client ID.
3. Store the App private key in the secret `RELEASE_APP_PRIVATE_KEY`.
4. Name the workflow in `.github/workflows/ci.yml` `ci`.
5. Configure CI to run on every push to `main`.
6. Give each push to `main` a unique concurrency group, as in [ci.yml](examples/ci.yml).
7. Add all required checks to CI, including health checks.
8. Copy the release example for your targets to `.github/workflows/release.yml`.
9. Declare the [release targets](#consumer-settings) under `jobs.release.with`.
10. Replace each `RELEASE_KIT_SHA` in the callers with the same full kit commit SHA.
11. Configure [trusted publishing](#registry-setup) for each registry you use.

The caller uses `workflows: [ci]` to start the release workflow after CI finishes.
The release gate checks the latest CI run for that exact push to `main`.
A missing, cancelled or failed run blocks the release. The gate checks only `ci.yml`.

If changesets remain after CI passes on the latest commit on `main`, the release App opens or updates the version PR.

## CI and the version PR

| Event | Result |
| --- | --- |
| Ordinary PR | CI runs the full test suite. |
| Version PR | The optional version PR check can let CI skip product tests. |
| Push to `main` | Full CI runs after every push, including a version PR merge. The release gate checks that commit. |
| Push of a `v*` tag | The kit checks the version and CI result for the tagged commit. The publishing jobs then build and verify the artifacts. |

### When CI can skip product tests

The version PR check requires a PR from `changeset-release/main` to `main` in the same repository.
It uses a read-only token to compare the author's App client ID with `RELEASE_APP_CLIENT_ID`.
Only release jobs use the private key.

The check examines the changes in the merge that GitHub prepares for the PR.
It permits these changes only.

- Version changes in package and desktop app manifests.
- Changes to dependency ranges that refer to new internal package versions, including ranges in private examples.
- Updates to changelogs.
- Removal of changesets that Changesets used.

All public npm packages and the desktop app must move to the same new version.
An inconsistent set of versions in a PR that changes only release metadata fails the check.
Changes to source files, workflows, the lockfile or other manifest fields require full CI.
CI also runs all tests if the check cannot verify the App or the changes.

Without a release caller, the check looks for public packages under `packages/*`.
If it cannot verify this layout, CI runs all tests.

### How the kit creates a version tag

By default, you create the version tag manually.
With `automatic-tags: true`, the kit checks the version PR merge again after full CI passes.
It compares the PR author with the App identity from the token step.
If the author and changes pass both checks, the release App creates the version tag.
The tag push starts publication for the selected release targets.

If the merge includes product changes, the kit cannot create the tag automatically.
For manual tagging, the commit must belong to `main` and pass CI.

1. Review the changes in the release commit.
2. Create a tag on that commit with the prefix `v` and the release version.
3. Push the tag to GitHub.

For example, the kit accepts `v1.2.3` for version `1.2.3` after it verifies the commit and CI result.

### Configure the version PR check

The [CI example](examples/ci.yml) applies one decision to the full test suite.
Each new push to a PR cancels the previous CI run for that PR.
Each push to `main` has its own concurrency group, so later pushes cannot cancel its CI run.
The version PR check needs only read access to repository contents.
The example includes the triggers, concurrency groups and `CI result` job.

1. Save the example as `.github/workflows/ci.yml`.
2. Replace `RELEASE_KIT_SHA` with the full kit commit SHA.
3. For one job, replace `jobs.tests.uses` with the existing `runs-on` and `steps` fields.
4. For multiple jobs, move the jobs and matrices into [tests.yml](examples/tests.yml) under `.github/workflows/`.
5. If `tests.yml` needs secrets, declare them under `on.workflow_call.secrets`.
6. Pass each declared secret by name from `jobs.tests.secrets` in `ci.yml`.
7. Require `CI result` in branch protection.
8. Check any rules that refer to individual job names.

The `needs` and `if` fields in `jobs.tests` control when the suite runs.
A single job can run directly in `ci.yml` without `tests.yml`.
The version PR check must succeed.
If the check requests tests, `CI result` requires those tests to pass.
Otherwise, `CI result` requires CI to skip those tests.
A failed check, missing decision, cancellation or unexpected skip causes `CI result` to fail.

### Retrying a release

| Condition | Action | Result |
| --- | --- | --- |
| CI failed or stopped early. | Rerun `ci.yml` on the same commit. | A later commit cannot authorize an earlier release. |
| Tag creation failed. | Rerun the release workflow that followed CI. | The kit keeps a matching tag. A tag on a different commit stops the run. |
| npm staged a package. | Approve or reject the package on npm before another attempt. | The registry resolves the pending publication. |
| Publication failed. | Rerun **all jobs in the original tag run**. | The kit checks CI again and identifies versions that still need publication. |
| Only Pages failed. | Rerun Pages from `main`. | The release result stays the same. |

If the tag already exists, another run of the release workflow after CI cannot trigger a new tag push.

## Release targets

| Input | Result |
| --- | --- |
| `npm` | The kit builds the workspace and packs unpublished versions. It tests the tarballs together, publishes those tarballs and creates a GitHub release. |
| `pypi` | The kit builds wheels and source distributions. The kit saves only new versions in an artifact. The caller publishes those files and creates attestations. |
| `rubygems` | A read-only job builds the gems and selects unpublished versions. A separate job signs and publishes those gems. |
| `app` | The kit builds the desktop app on each specified runner. It creates attestations and attaches the files to the GitHub release. |

### Registry setup

Each registry needs a trusted publisher for the consumer repository.

| Registry | Workflow file | Environment | Additional requirements |
| --- | --- | --- | --- |
| [npm](https://docs.npmjs.com/trusted-publishers/#troubleshooting) | `release.yml` in the consumer repository | None | The caller and the publishing job need `id-token: write`. The optional `npm-token` secret provides a fallback. |
| [PyPI](https://docs.pypi.org/trusted-publishers/troubleshooting/#reusable-workflows-on-github) | `release.yml` in the consumer repository | `release` | The caller needs a `pypi` job with `needs: release` and `id-token: write`. |
| [RubyGems](https://guides.rubygems.org/trusted-publishing/#using-reusable-workflows) | `release.yml` in `ember-workbench/release-kit` | `release` | For a pending trusted publisher, `rubygems-owner` must contain the numeric account ID of the owner. |

For PyPI, the kit checks the job dependency. The consumer repository controls the upload steps.
The [multi-registry example](examples/release-with-pypi.yml) passes `needs.release.outputs.pypi-artifact` to the `publish-pypi` Action.
If all versions exist on PyPI, the caller skips the upload job.
Repositories without Python packages can omit this job.

### Consumer settings

The caller declares all release targets under `jobs.release.with`.
The local tools read literal values from the YAML file. They cannot evaluate GitHub Actions expressions.

#### npm

The [npm example](examples/release.yml) enables automatic tagging.

```yaml
with:
  npm: true
  automatic-tags: true
```

All public npm packages and the desktop app share one version tag.
Python packages and Ruby gems can have independent versions.

#### Multiple registries

Each line under `pypi` or `rubygems` contains a directory and a registry name.
Spaces separate the fields. A third field on a RubyGems line can replace the default gemspec filename, `<name>.gemspec`.
The kit ignores directories that you omit from these lists.

```yaml
with:
  npm: true
  automatic-tags: true
  node-version: '22'
  legal-files: LICENSE
  pypi: |
    python/ledger-core     ledger-py-core
    python/ledger-django   ledger-django
    python/ledger-fastapi  ledger-fastapi
  rubygems: ruby/ledger-rails ledger-rails
  rubygems-owner: '257293' # Replace with your numeric ID or omit for existing gems.
```

#### Desktop app

The [desktop app example](examples/release-app.yml) uses the `release` environment and manual tags.

```yaml
with:
  app: true
  node-version: '24.11.1'
  app-build: pnpm package:desktop
  app-artifacts: desktop/out/Kiln-*
  app-os: macos-latest
```

#### Release inputs

| Input | Meaning | Default |
| --- | --- | --- |
| `repo` | Repository name in `owner/name` format. Local tools read the GitHub URL of `origin` if you omit this input. | Consumer repository |
| `node-version` | Node.js version | `'24'` |
| `automatic-tags` | Create a version tag after a verified version PR merge passes CI. | `false` |
| `npm` | Publish public npm packages. | `false` |
| `npm-packages` | Path pattern for npm packages | `packages/*` |
| `npm-tag` | Version rule for public npm packages. The kit supports only `fixed`. | `fixed` |
| `npm-build` | Command to build npm packages | `pnpm build` |
| `legal-files` | Required filenames in each npm tarball, separated by spaces | None |
| `pypi` | List of Python packages | None |
| `rubygems` | List of Ruby gems | None |
| `rubygems-owner` | RubyGems account ID | None |
| `prebuild` | Command to run before each Python or Ruby build | None |
| `app` | Build a desktop app. | `false` |
| `app-version` | Path to the desktop app manifest | `app/package.json` |
| `app-os` | Runner names, separated by spaces | `ubuntu-latest` |
| `app-build` | Command to build the desktop app | Required for desktop apps |
| `app-artifacts` | File pattern for the desktop app artifacts | Required for desktop apps |

### Local tools

These commands assume that the kit and consumer repository share a parent directory.
Changes to npm settings require npm 11.15.0 or later, an npm login and two-factor authentication.

1. Run `npm ci` in the kit directory.
2. Go to the root of the consumer repository.
3. Run the command for your task.

| Task | Command | Result |
| --- | --- | --- |
| Check publishing history | `node ../release-kit/tools/audit.mjs --check` | The audit reports packages that need attention. |
| Preview trusted publisher settings | `node ../release-kit/tools/trust.mjs` | The tool lists proposed changes. |
| Preview a new npm name | `node ../release-kit/tools/claim.mjs @scope/new-package` | The tool shows how it will claim the name. |

With `--yes`, `trust.mjs` changes npm settings.
With `--yes`, `claim.mjs` publishes a placeholder package, configures trusted publishing and deprecates the placeholder.

**Caution** — [unpublished.mjs](tools/unpublished.mjs) deletes files for versions that the registry already contains.
Use this tool only in a temporary directory of distribution files.

## GitHub Pages

The [Pages workflow](.github/workflows/pages.yml) needs a pnpm workspace and a site build command.
The default command is `pnpm build:pages`. The default output directory is `_site`.

1. Copy [pages.yml](examples/pages.yml) to `.github/workflows/pages.yml`.
2. Replace `RELEASE_KIT_SHA` with the full kit commit SHA.
3. Set the path filters for the site.
4. If necessary, set `build`, `directory` or `node-version` under `jobs.pages.with`.
5. To check the site URL after deployment, set `verify: true`.

The example deploys from `main` on matching pushes, manual runs and successful releases from version tags.
A version PR update cannot trigger a deployment.
A registry failure blocks only the deployment that follows the release.
A deployment failure does not change the release result.

The workflow uses the `github-pages` environment.
If deployment fails, the workflow waits 60 seconds before one more attempt.

### Deploy independently of releases

The example includes a trigger for successful releases. You can disable this trigger if the site has an independent schedule.

1. Remove `on.workflow_run` from the Pages caller.
2. Set `jobs.pages.if` to `github.ref == 'refs/heads/main'`.

Pages now runs only for matching pushes to `main` and manual runs on `main`.

## Repository layout

| Directory | Contents |
| --- | --- |
| [`.github/workflows/`](.github/workflows/) | CI, release, distribution build and Pages workflows |
| [`actions/`](actions/) | Action definitions and code |
| [`lib/`](lib/) | Configuration and registry code |
| [`tools/`](tools/) | Local publishing tools |
| [`examples/`](examples/) | Example callers and product tests |

### Test the kit

The working directory must be the root of the kit repository.

1. Run `npm ci`.
2. Run `npm test`.

The test report shows how many tests passed or failed.

[MIT license](LICENSE)
