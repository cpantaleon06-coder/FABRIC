#!/usr/bin/env bash
# Build local GitHub release assets from the checked-out revision. No publishing.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ -n "$(git status --porcelain)" ]]; then echo "Build releases from a clean checkout." >&2; exit 1; fi
version=$(node -p "require('./packages/core/package.json').version")
pnpm sdk:pack
pnpm docs:api
stage=$(mktemp -d "$PWD/dist/release-XXXXXXXX")
sdk="fabric-sdk-$version.zip"
api="fabric-api-$version.zip"
(cd "dist/sdk/$version" && sha256sum -c SHA256SUMS && zip -q -X "$stage/$sdk" SHA256SUMS README.md *.tgz *.mjs *.ts)
(cd dist/api && test -s index.html && zip -q -X -r "$stage/$api" .)
git rev-parse HEAD > "$stage/COMMIT"
(cd "$stage" && sha256sum "$sdk" "$api" COMMIT > SHA256SUMS)
echo "Release assets: $stage"
