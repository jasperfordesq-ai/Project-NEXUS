#!/bin/bash
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# Validate that both React nginx configs are ones nginx will actually START on.
#
# WHY THIS EXISTS
# ---------------
# On 30 September 2026 the F-359 fix added `client_header_timeout 30s;` inside
# the `/api/` location of both configs. That directive is valid only at http or
# server level — headers are read before a location is chosen — so nginx refused
# to start with
#
#   [emerg] "client_header_timeout" directive is not allowed here
#
# Nothing in the repository caught it. `ProductionFrontendApiProxyTest` checks
# the configs by reading them as TEXT, which is the right tool for "is the
# policy still there" and the wrong one for "will this parse". CI found it three
# jobs later in E2E Smoke Tests, and a deploy of that commit would have left the
# React container unable to start on every community hostname.
#
# The deploy scripts do run `nginx -t`, but only inside a container that is
# already being built from these files — by which point the bad config is
# already on the way to production. This runs the same check against the
# committed files, before anything is built.
#
# WHAT IT DOES
# ------------
# Renders each config through the nginx image's own envsubst entrypoint (both
# are installed as `/etc/nginx/templates/default.conf.template`) and runs
# `nginx -t`. Include targets the configs reference are created empty first,
# because a missing include is a genuine `nginx -t` failure and not the thing
# under test here.
#
# The upstream hostnames the configs name are pointed at localhost with
# --add-host. nginx resolves an upstream at config-test time and refuses to
# start if it cannot, so without this the check would fail for a reason that
# has nothing to do with whether the config is valid.
#
# It also greps the RENDERED config for a directive both files are known to
# contain, as a tripwire: if the render ever silently fails again, the check
# fails loudly instead of validating the image's stock config.
#
# Needs Docker. When Docker is unavailable it reports UNAVAILABLE and exits 2 —
# never a pass. CI has Docker; the deploy gate does not depend on this.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ROOT_POSIX="$ROOT"
# Docker Desktop needs a Windows-shaped host path for a bind mount; Git Bash's
# `pwd` gives /c/... which it silently fails to mount. `pwd -W` is the MSYS
# spelling and does not exist elsewhere, so this stays a no-op in CI.
case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*)
        ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -W)"
        export MSYS_NO_PATHCONV=1
        ;;
esac
IMAGE="nginx:1.30.6-alpine"
CONFIGS=(nginx.conf nginx.bluegreen.conf)

if ! docker info >/dev/null 2>&1; then
    echo "UNAVAILABLE: Docker is not running — the React nginx configs were NOT validated." >&2
    echo "  This is not a pass. CI runs it." >&2
    exit 2
fi

# Fetch the image first, with retries. Docker Hub intermittently refuses
# anonymous pulls from CI runners (429 Too Many Requests, or a spurious
# "authentication required - incorrect username or password"); on 16 Dec 2026
# that failed this gate twice in a row on a commit that changed no nginx file.
# A pull that still fails after the retries is reported as such and fails the
# gate: nothing here passes without the configs actually being checked.
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    pulled=0
    for delay in 0 15 45 90; do
        [ "$delay" -gt 0 ] && { echo "  retrying the $IMAGE pull in ${delay}s..." >&2; sleep "$delay"; }
        if docker pull --quiet "$IMAGE" >/dev/null 2>&1; then pulled=1; break; fi
    done
    if [ "$pulled" -ne 1 ]; then
        echo "FAIL: could not fetch $IMAGE from Docker Hub after 4 attempts — the React nginx configs were NOT validated." >&2
        docker pull "$IMAGE" >&2 || true
        exit 1
    fi
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
# Same reason as ROOT above: the include-target mounts need a Windows path too.
WORK_MOUNT="$WORK"
case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) WORK_MOUNT="$(cd "$WORK" && pwd -W)" ;;
esac

# The include targets. The Dockerfile creates these empty so nginx starts
# cleanly before any prerender snapshot exists; do the same here.
mkdir -p "$WORK/html/prerendered" "$WORK/nginx"
: > "$WORK/html/prerendered/.status-overrides.list"
: > "$WORK/html/prerendered/.maintenance-render-auth.list"
: > "$WORK/html/prerendered/.maintenance-render.htpasswd"
: > "$WORK/nginx/prerender-trusted-bot-ips.list"

failed=0

# Guard: the substitution list must stay complete. A new ${...} template
# variable would otherwise reach nginx unrendered and be reported as an unknown
# nginx variable — a confusing failure that looks like a config defect rather
# than a gap in this script.
EXPECTED_VARS='${NEXUS_API_UPSTREAM}
${NEXUS_CSP_EXTRA_ORIGINS}'
ACTUAL_VARS="$(grep -ohE '\$\{[A-Z_][A-Z0-9_]*\}' \
    "$ROOT_POSIX/react-frontend/nginx.conf" \
    "$ROOT_POSIX/react-frontend/nginx.bluegreen.conf" | sort -u)"
if [ "$ACTUAL_VARS" != "$EXPECTED_VARS" ]; then
    echo "FAIL: the nginx configs use template variables this check does not substitute." >&2
    echo "  expected:" >&2; echo "$EXPECTED_VARS" | sed 's/^/    /' >&2
    echo "  found:" >&2;    echo "$ACTUAL_VARS"   | sed 's/^/    /' >&2
    exit 1
fi


# check_conf CONF LABEL — render CONF and run `nginx -t` against it with the
# include targets as they currently stand in $WORK.
check_conf() {
    local conf="$1" label="$2" output
    printf '  %-44s ' "$label"

    # 🔴 The template is rendered EXPLICITLY rather than by letting the image's
    # entrypoint do it. `20-envsubst-on-templates.sh` only renders when the
    # container's command is `nginx` with serving arguments, so
    # `/docker-entrypoint.sh nginx -t` silently leaves the stock default.conf in
    # place — and then validates THAT. The first version of this script did
    # exactly that and passed with the F-359 defect deliberately reintroduced,
    # which is the whole reason this file exists. Render, then test what was
    # rendered.
    #
    # The template is mounted under /etc/nginx/ rather than /tmp/ because Git Bash
    # rewrites a container path that also exists on the host, and /tmp does.
    #
    # Only the ${...} template variables are substituted, and the guard below
    # fails if a new one is ever added without being listed here. Everything
    # else in these files is an nginx runtime variable ($host, $uri,
    # $http_user_agent ...) and must survive verbatim.
    if output="$(docker run --rm \
        --add-host api:127.0.0.1 \
        --add-host nexus-php-app:127.0.0.1 \
        --add-host api.project-nexus.ie:127.0.0.1 \
        -e NEXUS_API_UPSTREAM=api \
        -e NEXUS_CSP_EXTRA_ORIGINS= \
        -v "$ROOT/react-frontend/$conf:/etc/nginx/nexus-template.conf:ro" \
        -v "$WORK_MOUNT/html:/usr/share/nginx/html" \
        -v "$WORK_MOUNT/nginx/prerender-trusted-bot-ips.list:/etc/nginx/prerender-trusted-bot-ips.list:ro" \
        --entrypoint sh "$IMAGE" -c \
        'envsubst "\$NEXUS_API_UPSTREAM \$NEXUS_CSP_EXTRA_ORIGINS" < /etc/nginx/nexus-template.conf > /etc/nginx/conf.d/default.conf \
         && grep -q "location \^~ /api/" /etc/nginx/conf.d/default.conf \
         && nginx -t' 2>&1)"; then
        echo "OK"
    else
        echo "FAILED"
        echo "$output" | sed 's/^/      /' >&2
        failed=1
    fi
}

for conf in "${CONFIGS[@]}"; do
    check_conf "$conf" "$conf"
done

# 🔴 A POPULATED status map. Every pass above runs with the map empty, which is
# how production starts but not how it runs: a community paused for billing has
# a 503 entry for every page it publishes. With nginx's default
# map_hash_bucket_size (64 on this platform) the map holding pairc-goodman.com's
# 36 static pages would not build ("could not build map_hash, you should
# increase map_hash_bucket_size"), so every refresh of that community was
# refused and rolled back from 7 Dec 2026 until the setting was raised. This
# pass fills the map the way prerender-tenants.sh writes it — both key forms per
# route — for the longest live custom-domain host and a path-hosted community,
# using the script's own static route list, plus one 200-character key as
# headroom for deep sitemap routes.
PUBLIC_ROUTES_LIST="$(sed -n '/^PUBLIC_ROUTES=(/,/^)/p' "$ROOT_POSIX/scripts/prerender-tenants.sh" \
    | grep -oE '"/[^"]*"' | tr -d '"')"
[ "$(printf '%s\n' "$PUBLIC_ROUTES_LIST" | grep -c .)" -ge 20 ] || {
    echo "FAIL: could not read PUBLIC_ROUTES from scripts/prerender-tenants.sh" >&2
    exit 1
}
{
    echo "# Populated status map fixture (test-react-nginx-config-syntax.sh)"
    for base in accessible-minehead-and-coast.timebank.global uk.timebank.global/west-somerset; do
        printf '%s\n' "$PUBLIC_ROUTES_LIST" | while IFS= read -r route; do
            if [ "$route" = "/" ]; then
                case "$base" in */*) printf '    "%s" "503";\n    "%s/" "503";\n' "$base" "$base" ;;
                    *) printf '    "%s/" "503";\n' "$base" ;; esac
            else
                printf '    "%s%s" "503";\n    "%s%s/" "503";\n' "$base" "$route" "$base" "$route"
            fi
        done
    done
    printf '    "uk.timebank.global/west-somerset/help/%s" "503";\n' "$(printf 'a%.0s' $(seq 1 162))"
} > "$WORK/html/prerendered/.status-overrides.list"
check_conf nginx.bluegreen.conf "nginx.bluegreen.conf + paused-community map"

echo

if [ "$failed" -ne 0 ]; then
    echo "FAIL: a React nginx config will not start." >&2
    echo "  A deploy of this would leave the React container down on every community hostname." >&2
    exit 1
fi

echo "PASS: both React nginx configs parse and nginx will start on them."
