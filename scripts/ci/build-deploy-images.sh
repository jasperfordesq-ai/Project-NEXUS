#!/usr/bin/env bash
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# Builds the three images one deploy needs, then publishes them for the server
# to download. Runs on GitHub: .github/workflows/deploy-images.yml.
#
#   bash scripts/ci/build-deploy-images.sh list-settings
#   bash scripts/ci/build-deploy-images.sh build   <commit>
#   bash scripts/ci/build-deploy-images.sh publish <commit> <result.json>
#   bash scripts/ci/build-deploy-images.sh try-settings <website image>
#
# It builds with the server's own compose files, so what GitHub builds cannot
# drift from what the server would have built.
#
# 🔴 The published images are PUBLIC, so everything in them must be public too:
#   - the folder must hold exactly the commit and nothing else, which is checked
#     before building (a stray .env or upload must never end up in an image);
#   - the website is built with stand-ins instead of this platform's settings
#     (see scripts/deploy/website-settings/fill-settings.sh), which is checked
#     before publishing.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

REPOSITORY="${NEXUS_PREBUILT_REPOSITORY:-ghcr.io/jasperfordesq-ai/project-nexus}"
PIECES=(app frontend webuk)
SITE=/usr/share/nginx/html

die() { echo "FAILED: $*" >&2; exit 1; }

# One command inside a finished image, with no network. MSYS_NO_PATHCONV stops
# Git Bash on Windows rewriting the paths, for a trial run on a dev machine.
in_image() {
    local image="$1" program="$2"; shift 2
    MSYS_NO_PATHCONV=1 docker run --rm --network none --entrypoint "$program" "$image" "$@"
}

# The name compose.bluegreen.yml and compose.webuk.bluegreen.yml give each image.
local_name() {
    case "$1" in
        app)      echo "nexus-php-app" ;;
        frontend) echo "nexus-react-prod" ;;
        webuk)    echo "nexus-webuk" ;;
    esac
}
published_name() { echo "$REPOSITORY:$1-$2"; }

# "VITE_NAME ENV_NAME" for every website setting that comes from the server's
# .env, read from the one place that lists them.
list_settings() {
    sed -n '/^  frontend:/,/^  queue:/p' compose.bluegreen.yml | tr -d '\r' \
        | sed -nE 's/^        (VITE_[A-Z0-9_]+): \$\{([A-Z0-9_]+)(:-[^}]*)?\}$/\1 \2/p'
}

check_commit() {
    [[ "$1" =~ ^[0-9a-f]{40}$ ]] || die "'$1' is not a full commit id."
    [ "$(git rev-parse HEAD)" = "$1" ] || die "this folder is at $(git rev-parse HEAD), not $1."
}

build() {
    local commit="$1" short="${1:0:12}" env_file piece name var
    check_commit "$commit"
    [ -z "$(git status --porcelain --ignored)" ] \
        || die "this folder has files that are not in the commit. The images are public, so only the commit itself may go in."

    env_file="$(mktemp)"
    # The website shows CHANGELOG.md; bluegreen-deploy.sh copies it in the same way.
    trap 'rm -f "'"$env_file"'" react-frontend/CHANGELOG.md' EXIT
    cp CHANGELOG.md react-frontend/CHANGELOG.md

    while read -r name var; do
        printf '%s=@@NEXUS:%s:%s@@\n' "$var" "$short" "$name"
    done < <(list_settings) > "$env_file"
    [ -s "$env_file" ] || die "found no website settings in compose.bluegreen.yml."
    # Settings compose insists on having, which only running containers use.
    { grep -hoE '\$\{[A-Z0-9_]+:\?' compose.bluegreen.yml compose.webuk.bluegreen.yml || true; } \
        | tr -d '${:?' | sort -u | sed 's/$/=not-used-by-the-build/' >> "$env_file"

    BUILD_COMMIT="$short" NEXUS_ENV_FILE="$env_file" BUILDX_NO_DEFAULT_ATTESTATIONS=1 \
        docker compose --env-file "$env_file" -p nexus-deploy-images \
        -f compose.bluegreen.yml -f compose.webuk.bluegreen.yml \
        build --no-cache "${PIECES[@]}"

    # The server refuses an image whose labels do not name its commit and piece.
    for piece in "${PIECES[@]}"; do
        printf 'FROM %s:%s\n' "$(local_name "$piece")" "$short" \
            | BUILDX_NO_DEFAULT_ATTESTATIONS=1 docker build --quiet --pull=false \
                --label "org.opencontainers.image.title=Project NEXUS ($piece)" \
                --label "org.opencontainers.image.source=https://github.com/jasperfordesq-ai/Project-NEXUS" \
                --label "org.opencontainers.image.licenses=AGPL-3.0-or-later" \
                --label "org.opencontainers.image.revision=$commit" \
                --label "ie.project-nexus.piece=$piece" \
                --tag "$(published_name "$piece" "$commit")" - >/dev/null
        echo "Built $(published_name "$piece" "$commit")"
    done
    check_images "$commit"
}

# Runs the server's settings step on a throwaway copy, with made-up values, so
# that a website it would refuse is found here and not half-way through a deploy.
try_settings() {
    local name var; local -a made_up=()
    while read -r name var; do made_up+=(-e "$name=made-up"); done < <(list_settings)
    MSYS_NO_PATHCONV=1 docker run --rm -i --network none "${made_up[@]}" --entrypoint sh "$1" -s "$SITE" \
        < scripts/deploy/website-settings/fill-settings.sh >/dev/null \
        || die "the server's settings step would refuse this website. The lines above say why."
    echo "  The server's settings step works on it"
}

# Proves the images are what the server expects, before anything is published.
check_images() {
    local commit="$1" short="${1:0:12}" website standins name var
    website="$(published_name frontend "$commit")"

    in_image "$(published_name app "$commit")" php -r 'exit(extension_loaded("redis") ? 0 : 1);' \
        || die "the API image cannot load its Redis extension."
    in_image "$website" cat "$SITE/build-info.json" | grep -qF "\"$short\"" \
        || die "the website does not say it is $short."

    # Every setting the code reads must have left its stand-in behind. One that
    # did not would be missing from the live site, with nothing to report it.
    standins="$(in_image "$website" grep -rhoE '@@NEXUS:[0-9a-f]{12}:VITE_[A-Z0-9_]+@@' "$SITE" | sort -u)"
    while read -r name var; do
        if grep -rqE "import\.meta\.env\.$name([^A-Z0-9_]|\$)" react-frontend/src \
            --include='*.ts' --include='*.tsx' --exclude='*.test.ts' --exclude='*.test.tsx' --exclude-dir=__tests__; then
            grep -qxF "@@NEXUS:$short:$name@@" <<< "$standins" \
                || die "the website's code uses $name, but its stand-in is not in the built website."
            echo "  $name: stand-in in place"
        fi
    done < <(list_settings)
    try_settings "$website"
}

publish() {
    local commit="$1" result="$2" piece image digest images=""
    check_commit "$commit"
    case "$REPOSITORY" in
        localhost:*) ;;
        *) [ "${GITHUB_ACTIONS:-}" = "true" ] || die "only GitHub publishes to $REPOSITORY." ;;
    esac
    for piece in "${PIECES[@]}"; do
        image="$(published_name "$piece" "$commit")"
        docker push --quiet "$image" >/dev/null
        digest="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$image" \
            | tr -d '\r' | grep -F "$REPOSITORY@" | head -1 | cut -d@ -f2)"
        [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || die "no fingerprint came back for $image."
        echo "Published $piece: $digest"
        images+="${images:+, }\"$piece\": \"$digest\""
    done
    printf '{"commit": "%s", "repository": "%s", "images": {%s}}\n' "$commit" "$REPOSITORY" "$images" > "$result"
}

case "${1:-}" in
    list-settings) list_settings ;;
    build)         build "${2:-}" ;;
    publish)       publish "${2:-}" "${3:?usage: publish <commit> <result.json>}" ;;
    try-settings)  try_settings "${2:?usage: try-settings <website image>}" ;;
    *) die "usage: build-deploy-images.sh list-settings | build <commit> | publish <commit> <result.json> | try-settings <image>" ;;
esac
