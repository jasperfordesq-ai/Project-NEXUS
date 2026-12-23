#!/usr/bin/env bash
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# Updates whose pieces GitHub built, instead of this server.
#
# WHY. Building the website needs more memory than a small server has. Measured
# on the live server from 23 November to 22 December 2026: a typical hour peaked
# at 5.2 GB in use, an hour with an update at up to 8.3 GB, for about two
# minutes while the website was built. A server with 8 GB cannot do that without
# putting the live site at risk. Downloading a finished piece needs almost none.
#
# HOW. scripts/deploy.sh asks GitHub to build the exact commit being deployed
# (.github/workflows/deploy-images.yml) and passes the result to the engine:
#
#   --prebuilt-images app@sha256:…,frontend@sha256:…,webuk@sha256:…
#
# 🔴 Fingerprints (digests), never names. A name can be moved to point at
# something else after it was checked; a fingerprint cannot.
# 🔴 Never fall back to building here when a download fails. On a small server
# that fallback IS the outage this file exists to prevent, and it would happen
# without anyone asking for it.
#
# Sourced by bluegreen-deploy.sh and phases/prune-images.sh.
# Tests: scripts/test/test-prebuilt-images-server.sh.

PREBUILT_IMAGES=""
PREBUILT_REQUESTED=0
PREBUILT_REPOSITORY="${NEXUS_PREBUILT_REPOSITORY:-ghcr.io/jasperfordesq-ai/project-nexus}"
# The website as GitHub built it, before this server's own settings go in.
PREBUILT_WEBSITE_IMAGE="nexus-react-prebuilt"
PREBUILT_COMPOSE_OVERLAY="compose.prebuilt.bluegreen.yml"
# The website's build may use 4 GB by itself (NODE_OPTIONS in
# react-frontend/Dockerfile.bluegreen), and the API is built beside it.
MIN_FREE_MEMORY_TO_BUILD_MB=5000

prebuilt_enabled() {
    [ "$PREBUILT_REQUESTED" = "1" ]
}

# The fingerprint given for one piece (app, frontend or webuk).
prebuilt_digest() {
    local piece="$1" entry
    local -a entries=()
    IFS=',' read -r -a entries <<< "$PREBUILT_IMAGES"
    for entry in "${entries[@]}"; do
        if [ "${entry%%@*}" = "$piece" ]; then
            printf '%s\n' "${entry#*@}"
            return 0
        fi
    done
    return 1
}

# Settles where the images come from. Called after flag parsing and before
# detaching, so the person who typed the command sees a refusal instead of
# finding it later in a background log.
check_image_source() {
    local mode="${1:-deploy}"
    if ! prebuilt_enabled; then
        # Checked again right before building: memory can run out in between.
        if [ "$mode" = "deploy" ]; then require_memory_to_build_here || exit 2; fi
        return 0
    fi

    if [ "$mode" != "deploy" ]; then
        log_err "--prebuilt-images is only for a deploy. A $mode uses the version already on this server."
        exit 2
    fi

    local entry='(app|frontend|webuk)@sha256:[0-9a-f]{64}'
    if ! [[ "$PREBUILT_IMAGES" =~ ^$entry(,$entry)*$ ]]; then
        log_err "--prebuilt-images needs a list like app@sha256:<64 hex>,frontend@sha256:<64 hex>,webuk@sha256:<64 hex>."
        log_err "Got: '$PREBUILT_IMAGES'"
        exit 2
    fi

    local names repeated piece
    names="$(tr ',' '\n' <<< "$PREBUILT_IMAGES" | cut -d@ -f1 | sort)"
    repeated="$(uniq -d <<< "$names")"
    if [ -n "$repeated" ]; then
        log_err "--prebuilt-images names a piece more than once: $repeated"
        exit 2
    fi
    local -a needed=(app frontend)
    if webuk_enabled; then needed+=(webuk); fi
    for piece in "${needed[@]}"; do
        if ! grep -qx -- "$piece" <<< "$names"; then
            log_err "--prebuilt-images does not include the '$piece' piece, which this deploy needs."
            exit 2
        fi
    done

    # GitHub names the website's files by their contents, before this server's
    # settings go in. The same version therefore always has the same names, and a
    # browser keeps a file for a year by its name.
    if [ -n "${NEXUS_DEPLOY_SHA:-}" ] \
        && docker image inspect "nexus-react-prod:${NEXUS_DEPLOY_SHA:0:12}" >/dev/null 2>&1; then
        log_warn "This version has been on this server before. If you changed a website setting in .env,"
        log_warn "browsers that already have this version keep the old setting for up to a year."
        log_warn "To change it for everyone, deploy a new commit."
    fi
}

# Downloads one piece and refuses it unless it says it is that piece, built
# from this commit.
download_prebuilt_image() {
    local piece="$1" commit="$2"
    local digest ref attempt built_commit built_piece
    digest="$(prebuilt_digest "$piece")" || return 1
    ref="$PREBUILT_REPOSITORY@$digest"

    log_info "Downloading '$piece' from GitHub: $ref"
    for attempt in 1 2 3; do
        if docker pull --quiet "$ref" >/dev/null; then
            break
        fi
        if [ "$attempt" -eq 3 ]; then
            log_err "'$piece' could not be downloaded after 3 tries: $ref"
            log_err "If Docker said denied or unauthorized, the images on GitHub are not public yet: see docs/DEPLOYMENT.md."
            return 1
        fi
        log_warn "Download failed (try $attempt of 3). Trying again shortly."
        sleep "${NEXUS_PREBUILT_RETRY_SECONDS:-10}"
    done

    built_commit="$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$ref")" || return 1
    if [ "$built_commit" != "$commit" ]; then
        log_err "'$piece' was built from commit '${built_commit:-none recorded}', but this deploy is for $commit. Refusing it."
        return 1
    fi
    built_piece="$(docker image inspect --format '{{ index .Config.Labels "ie.project-nexus.piece" }}' "$ref")" || return 1
    if [ "$built_piece" != "$piece" ]; then
        log_err "The fingerprint given for '$piece' is really '${built_piece:-unlabelled}'. Refusing it."
        return 1
    fi
    log_ok "'$piece' downloaded and confirmed as ${commit:0:12}"
}

# GitHub builds the website with stand-ins where this server's own settings go,
# so no setting is ever stored on GitHub. This puts the real ones in, using the
# same list in compose.bluegreen.yml that a build on this server uses.
finish_prebuilt_website() {
    local release_dir="$1" ref="$2"
    export NEXUS_PREBUILT_FRONTEND="$PREBUILT_WEBSITE_IMAGE:$BUILD_COMMIT"
    docker tag "$ref" "$NEXUS_PREBUILT_FRONTEND" || return 1
    log_info "Putting this server's own settings into the website"
    if ! NEXUS_EXTRA_COMPOSE_FILE="$PREBUILT_COMPOSE_OVERLAY" \
        compose_for_release "$release_dir" build --no-cache frontend; then
        log_err "This server's settings could not be put into the website. The lines above say which one."
        return 1
    fi
}

# Downloads every piece first, and only then gives them the names the rest of
# the engine expects, so a failure part-way leaves nothing half-named.
fetch_prebuilt_images() {
    local release_dir="$1" commit="$2" piece ref
    shift 2
    for piece in "$@"; do
        download_prebuilt_image "$piece" "$commit" || return 1
    done
    for piece in "$@"; do
        ref="$PREBUILT_REPOSITORY@$(prebuilt_digest "$piece")"
        case "$piece" in
            app)      docker tag "$ref" "nexus-php-app:$BUILD_COMMIT" || return 1 ;;
            webuk)    docker tag "$ref" "nexus-webuk:$BUILD_COMMIT" || return 1 ;;
            frontend) finish_prebuilt_website "$release_dir" "$ref" || return 1 ;;
        esac
    done
}

# Refuses to build here without enough free memory: the live site is running on
# this same server. Free memory is what counts, not the size of the server.
require_memory_to_build_here() {
    local free_mb insist
    if [ "${NEXUS_ALLOW_LOW_MEMORY_BUILD:-0}" = "1" ]; then
        log_warn "NEXUS_ALLOW_LOW_MEMORY_BUILD=1: building here without checking the memory."
        return 0
    fi
    free_mb="$(awk '/^MemAvailable:/ { print int($2 / 1024) }' "${NEXUS_MEMINFO_FILE:-/proc/meminfo}" 2>/dev/null || true)"
    if ! [[ "$free_mb" =~ ^[0-9]+$ ]]; then
        log_warn "Could not read how much memory is free. Building here anyway."
        return 0
    fi
    if [ "$free_mb" -lt "$MIN_FREE_MEMORY_TO_BUILD_MB" ]; then
        log_err "REFUSING TO BUILD HERE: only $free_mb MB of memory is free, and the build needs $MIN_FREE_MEMORY_TO_BUILD_MB MB."
        log_err "Running out part-way could take the live site down with it."
        log_err "Let GitHub build it: run bash scripts/deploy.sh without --build-on-server."
        insist="sudo env NEXUS_ALLOW_LOW_MEMORY_BUILD=1 ${NEXUS_DEPLOY_SHA:+NEXUS_DEPLOY_SHA=$NEXUS_DEPLOY_SHA }"
        insist+="bash scripts/deploy/bluegreen-deploy.sh deploy --detach"
        if webuk_enabled; then insist+=" --with-webuk"; fi
        log_err "To build here anyway: $insist"
        return 1
    fi
}
