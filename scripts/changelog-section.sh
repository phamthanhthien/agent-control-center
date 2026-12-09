#!/usr/bin/env bash
# Print the CHANGELOG.md section of a release tag (`acc-vX.Y.Z` -> `## X.Y.Z`), then a note about npm.
# Usage: changelog-section.sh <tag> [changelog-file]
set -euo pipefail

tag="${1:?usage: changelog-section.sh <tag> [changelog-file]}"
file="${2:-CHANGELOG.md}"
version="${tag#acc-v}"

if [ "$version" = "$tag" ] || [ -z "$version" ]; then
  echo "Tag '$tag' does not look like acc-vX.Y.Z" >&2
  exit 1
fi

section="$(awk -v heading="## $version" '
  $0 == heading { found = 1; next }
  found && /^## / { exit }
  found { print }
' "$file")"

# Drop leading and trailing blank lines.
section="$(printf '%s\n' "$section" | sed -e '/./,$!d' | sed -e ':a' -e '/^\n*$/{$d;N;ba' -e '}')"

if [ -z "$(printf '%s' "$section" | tr -d '[:space:]')" ]; then
  echo "No CHANGELOG section '## $version' with content in $file" >&2
  exit 1
fi

printf '%s\n\nThe npm version appears after the maintainer approves the staged publish.\n' "$section"
