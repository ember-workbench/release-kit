# Ember Workbench release kit

The kit provides reusable workflows for GitHub Actions.
Each consumer repository controls its tests and selects its release targets in `.github/workflows/release.yml`.
GitHub Pages uses a separate workflow.

[Glossary](GLOSSARY.md) · [Release notes](CHANGELOG.md)

## Choose what to adopt

| Goal | Files in the consumer repository |
| --- | --- |
| Skip product tests on draft version PRs | A job condition in your own [ci.yml](examples/ci.yml) |
| Publish releases | [release.yml](examples/release.yml) and an existing `ci.yml` |
| Deploy a site | [pages.yml](examples/pages.yml) and a site build command |

The consumer repository controls CI. The kit uses the result of `ci.yml` on `main`.
Each repository decides whether to [skip product tests on draft version PRs](#ci-and-the-version-pr).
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
7. Include each check that must block a release in `ci.yml`.
8. Copy the release example for your targets to `.github/workflows/release.yml`.
9. Keep the [publisher jobs](#consumer-settings) for your release targets.
10. Replace each `RELEASE_KIT_SHA` in the callers with the same full kit commit SHA.
11. Configure [trusted publishing](#registry-setup) for each registry you use.

Each push to `main` starts release preparation alongside CI.
If the latest commit contains changesets, the release App opens a draft version PR or updates the existing PR.
Updates preserve the current draft or ready state.

The caller uses `workflows: [ci]` to check the merge after CI finishes.
A missing, cancelled or failed CI run blocks automatic tagging and publication.

## CI and the version PR

Each consumer repository selects its product tests. The kit uses the CI result to control releases.

### Skip product tests on draft version PRs

The [CI example](examples/ci.yml) reserves `changeset-release/main` for version PRs in the consumer repository.
Add `ready_for_review` to each PR workflow that skips draft version PRs.
Keep `opened`, `synchronize` and `reopened` in the event list.
Use this condition on each product job.

```yaml
if: >-
  github.event.pull_request.draft != true ||
  github.head_ref != 'changeset-release/main' ||
  github.event.pull_request.head.repo.full_name != github.repository
```

| Event | Result in the example |
| --- | --- |
| Draft PR from the local version branch | GitHub skips the product job. |
| Mark the version PR ready for review | GitHub runs the product job now and on subsequent updates. |
| Other PR, including a fork with the same branch name | GitHub runs the product job. |
| Push to `main`, including a version PR merge | Full CI runs. Each push has a separate concurrency group. |

Each new push to a PR cancels its previous CI run.
The condition applies only to the job that contains it.
Independent workflows keep their own triggers and conditions.

### How the kit creates a version tag

By default, you create the version tag manually.
With `automatic-tags: true`, the kit checks the merged commit after full CI passes.
The PR must come from the release App and merge the local version branch into `main`.
The kit compares the PR author with the App identity from the token step.

The kit permits version changes, matching internal dependency updates, changelog updates and removal of consumed changesets.
All public npm packages and the desktop app must move to the same new version.
Changes to source files, workflows, the lockfile or unrelated manifest fields block automatic tagging.

If these checks pass, the release App creates the version tag.
The tag push starts publication for the selected release targets.

For manual tagging, the commit must belong to `main` and pass CI.

1. Review the changes in the release commit.
2. Create a tag on that commit with the prefix `v` and the release version.
3. Push the tag to GitHub.

For example, the kit accepts `v1.2.3` for version `1.2.3` after it verifies the commit and CI result.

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

| Caller job | Result |
| --- | --- |
| `npm` | The kit builds the workspace and packs unpublished versions. It tests the tarballs together, publishes those tarballs and creates a GitHub release. |
| `pypi` | The kit builds wheels and source distributions. The kit saves only new versions in an artifact. The caller publishes those files and creates attestations. |
| `rubygems` | A read-only job builds the gems and selects unpublished versions. The caller signs and publishes those gems. |
| `app` | The kit builds the desktop app on each specified runner. It creates attestations and attaches the files to the GitHub release. |

### Consumer settings

The `release` job checks CI, updates the version PR and creates automatic tags.
Only a verified tag push sets `publish` to `true`.
The `sha` output identifies the verified commit. The `version` output contains the tag version without the `v` prefix.

| Input to `release` | Default | Purpose |
| --- | --- | --- |
| `automatic-tags` | `false` | Tag a verified version PR merge. |
| `version-files` | `packages/*` | Select public package manifests, an app manifest or both. |
| `node-version` | `24` | Select Node.js for Changesets. |

All selected manifests must have the same version.
For a combined release, use `version-files: packages/* app/package.json`.
Python packages and Ruby gems can have independent versions.

Each publisher or distribution build depends on `release`.
The caller checks `needs.release.outputs.publish == 'true'` and passes `needs.release.outputs.sha` to the job.
The caller also serializes tag runs until all jobs finish.

| Example | Settings |
| --- | --- |
| [npm](examples/release.yml) | The `publish-npm` Action defaults to `packages/*` and `pnpm build`. Set `packages`, `build`, `node-version` or `legal-files` as necessary. |
| [Multiple registries](examples/release-with-pypi.yml) | Each read-only build takes `registry`, `packages` and optional `prebuild` and `node-version` inputs. Each upload job uses its build's `artifact` output. |
| [Desktop app](examples/release-app.yml) | Set `runs-on` in the caller. Give `publish-app` the `build` command and `artifacts` glob. Use a matrix for multiple runners. |

For npm, separate required legal filenames with spaces.
For Python and Ruby, list one directory and registry name per line under `packages`.
An optional third field on a Ruby line replaces the default gemspec filename, `<name>.gemspec`.
The upload job skips publication when the build returns an empty artifact name.

### Registry setup

Each trusted publisher uses `release.yml` in the consumer repository.
Only the publishing jobs need `id-token: write`.

| Registry | Environment | Additional settings |
| --- | --- | --- |
| [npm](https://docs.npmjs.com/trusted-publishers/) | None | The optional `npm-token` input provides a fallback. The job needs `contents: write` for the GitHub release. |
| [PyPI](https://docs.pypi.org/trusted-publishers/) | `release` | The `pypi` job calls `publish-pypi` with its artifact. |
| [RubyGems](https://guides.rubygems.org/trusted-publishing/) | `release` | Leave the optional workflow repository fields blank. For a pending publisher, set `owner` on `publish-rubygems` to the numeric account ID. |

### Update an existing caller

The new workflow changes the caller inputs. Update the jobs and their kit pins in the same PR.
The local tools read literal settings from the caller. They cannot evaluate GitHub Actions expressions.

1. Keep the existing `release.yml` filename, release App and version branch.
2. Copy the matching example's triggers, concurrency settings and jobs.
3. Move registry settings from `jobs.release.with` to the corresponding build and upload jobs.
4. Set `version-files` if the existing version manifests differ from `packages/*`.
5. Retain the existing automatic tagging setting and package lists.
6. Pin all kit references in the release caller to the same commit SHA.

The next push to `main` can refresh the existing version PR before CI finishes.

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
By default, the workflow fetches one commit from `main`.
Some site builds use `git describe` to select source files from a version tag.

1. Copy [pages.yml](examples/pages.yml) to `.github/workflows/pages.yml`.
2. Replace `RELEASE_KIT_SHA` with the full kit commit SHA.
3. Set the path filters for the site.
4. If necessary, set `build`, `directory` or `node-version` under `jobs.pages.with`.
5. If the build needs all Git history and tags, set `fetch-depth: 0` under `jobs.pages.with`.
6. To check the site root after deployment, set `verify: true`.
7. To check a specific page instead, set `verify-path` to a relative path such as `guide/start.md`.

The example deploys from `main` on matching pushes, manual runs and successful releases from version tags.
A version PR update cannot trigger a deployment.
A registry failure blocks only the deployment that follows the release.
A deployment failure does not change the release result.

Pages builds cache the pnpm store by default.
To disable caching, set `cache: false` under `jobs.pages.with`.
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

### Skillsaw setup

Use Node.js 24 and npm. Run these steps from the root of the kit repository.

1. Install the development dependencies from [package-lock.json](package-lock.json).

   ```sh
   npm ci --include=dev --ignore-scripts
   ```

2. Copy the Skillsaw skills and rules into the checkout.

   ```sh
   npx --no @skillsaw/cli install
   ```

3. Check that Skillsaw reads the [project configuration](.skillsaw/config.json).

   ```sh
   npx --no @skillsaw/cli livery show
   ```

Skillsaw shows the project name. Git ignores the local skills and rules.

[MIT license](LICENSE)
