# Release notes

## Unreleased

- Add `main` to the release caller's push triggers. The release App now updates version PRs without waiting for CI.
- New version PRs start as drafts. The CI example runs product tests when you mark them ready for review.

## 0.2.0

- The release workflow now returns `publish`, `sha` and `version`. [Update the caller](README.md#update-an-existing-caller) when you change the kit pin.
- Consumer jobs call the npm, PyPI, RubyGems and desktop publishing Actions. Python and Ruby builds retain read-only permissions.
- The Pages workflow accepts `fetch-depth`. The default is `1`. A value of `0` fetches all Git history and tags.
- The CI example skips product tests for PRs from the local `changeset-release/main` branch.
- The kit no longer provides the `changes.yml` workflow or the `check-version-pr` Action.
- Automatic tagging still requires successful CI, the release App identity and a merge that changes only release metadata.

## 0.1.0

This release provides reusable GitHub Actions workflows.
Each consumer repository selects release targets in `release.yml` and controls its own tests.

- The release App opens or updates the version PR after CI passes on the latest commit on `main`.
- The optional version PR check lets CI skip product tests for changes to release metadata only.
- Full CI runs after the merge. Automatic tagging requires `automatic-tags: true`. Manual tagging remains the default.
- Before publication, the kit checks the version tag and the CI result for the same commit.
- The kit supports npm, PyPI, RubyGems and desktop apps. GitHub Pages uses a separate workflow.

The [setup instructions](README.md#set-up-releases) describe the release workflow.
The [glossary](GLOSSARY.md) defines the release terms.
