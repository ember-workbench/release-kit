#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob

gems=(dist/gems/*.gem)
if (( ${#gems[@]} == 0 )); then
  echo '::error::No verified gems to publish.'
  exit 1
fi

for gem in "${gems[@]}"; do
  gem exec sigstore-cli:0.2.3 sign "$gem" --bundle "$gem.sigstore.json"
  gem push "$gem" --attestation "$gem.sigstore.json"
done
