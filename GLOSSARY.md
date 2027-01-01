# Glossary

These terms apply to the [Ember Workbench release kit](README.md).

| Term | Meaning |
| --- | --- |
| artifact | A file or group of files that a workflow saves for another job or a user. |
| automatic tagging | The release App creates a version tag after the release gate accepts a version PR merge. |
| caller | A workflow in the consumer repository that calls a reusable workflow. |
| changeset | A Markdown file in `.changeset/` that describes a change and specifies which package versions to increase. |
| Changesets | The tool that uses changesets to update package versions and changelogs. |
| CI | Continuous integration. The `ci` workflow runs the checks that the consumer repository requires. |
| commit SHA | The full Git identifier for a commit. A caller uses this identifier to select a specific kit revision. |
| consumer repository | A repository that uses the kit to check changes, publish a release or deploy a site. |
| desktop app | The software that the kit builds for the operating systems in `app-os`. |
| full CI | All checks that the consumer repository requires for a push to `main`. |
| manifest | A file that describes a package or desktop app. For example, `package.json` contains the version. |
| PR | Pull request. A contributor or the release App proposes changes to a branch through a PR. |
| registry | A service that stores and distributes packages. The kit supports npm, PyPI and RubyGems. |
| release App | The GitHub App that opens and updates version PRs. It can also create version tags. |
| release gate | The check that requires successful CI for the exact commit on `main` before release work can continue. |
| release target | A package registry or a desktop app build that the caller selects. |
| reusable workflow | A GitHub Actions workflow that another workflow can call with inputs and secrets. |
| trusted publishing | A registry uses the identity of a workflow to authorize publication without a permanent registry token. |
| version PR | The PR from `changeset-release/main` to `main` that updates versions and changelogs. |
| version PR check | The optional check that verifies the release App and the changes in a version PR before CI skips product tests. |
| version tag | A Git tag such as `v1.2.3` that identifies the commit to publish. |
