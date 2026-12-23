#!/usr/bin/env bash
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# The server side of an update whose pieces GitHub built (--prebuilt-images).
#
# Contract pinned here:
#   1. The flag is checked BEFORE anything happens: a missing, malformed,
#      repeated or incomplete list is refused, never treated as "build here".
#   2. Every piece is downloaded by its exact fingerprint (digest) and refused
#      unless its labels name this commit and this piece.
#   3. A failed download stops the update. It never falls back to building on
#      the server, and it happens before the spare colour is taken down, so the
#      way back to the previous version is still there.
#   4. Building on the server is refused when there is not enough free memory
#      for it, because the live site is running on the same server.
#   5. The names used only while downloading are removed afterwards. Docker's
#      own clean-up never removes them, so they would fill the disk.
#
# docker is a stub that records what it was asked to do. No network.
#
# Run: bash scripts/test/test-prebuilt-images-server.sh

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENGINE="$ROOT/scripts/deploy/bluegreen-deploy.sh"
LIB="$ROOT/scripts/deploy/lib/prebuilt-images.sh"
PRUNE="$ROOT/scripts/deploy/phases/prune-images.sh"
WORK="$(mktemp -d -t nexus-prebuilt-XXXXXX)"
trap 'rm -rf "$WORK"' EXIT

pass=0; fail=0
ok()  { echo "  PASS  $1"; pass=$((pass + 1)); }
bad() { echo "  FAIL  $1"; fail=$((fail + 1)); [ -n "${2:-}" ] && printf '%s\n' "$2" | sed 's/^/          /'; return 0; }
same() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected [$2]
got      [$3]"; fi; }
has()  { if grep -qF -- "$3" <<<"$2"; then ok "$1"; else bad "$1" "missing: $3
in: $2"; fi; }
hasnt() { if grep -qF -- "$3" <<<"$2"; then bad "$1" "should not contain: $3"; else ok "$1"; fi; }

if [ ! -f "$LIB" ]; then
    echo "  FAIL  $LIB does not exist"
    echo "RESULT: 1 failure(s)"; exit 1
fi

COMMIT=0123456789abcdef0123456789abcdef01234567
OTHER=ffffffffffffffffffffffffffffffffffffffff
D_APP="sha256:$(printf 'a%.0s' {1..64})"
D_WEB="sha256:$(printf 'b%.0s' {1..64})"
D_ACC="sha256:$(printf 'c%.0s' {1..64})"
GOOD="app@$D_APP,frontend@$D_WEB,webuk@$D_ACC"
REPO=ghcr.io/jasperfordesq-ai/project-nexus

# ---------------------------------------------------------------------------
# A docker that records every call and answers from files in $STUB.
# ---------------------------------------------------------------------------
STUB="$WORK/stub"; mkdir -p "$STUB" "$WORK/bin"
cat > "$WORK/bin/docker" <<'DOCKER'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$STUB/calls"
case "$1" in
    pull)
        n="$(cat "$STUB/pull-failures" 2>/dev/null || echo 0)"
        if [ "$n" -gt 0 ]; then echo $((n - 1)) > "$STUB/pull-failures"; echo "denied" >&2; exit 1; fi
        ;;
    image)
        ref="${!#}"
        case "$*" in
            *nexus-react-prod:*) grep -qxF -- "$ref" "$STUB/on-this-server" 2>/dev/null || exit 1 ;;
            *org.opencontainers.image.revision*) cat "$STUB/revision" ;;
            *ie.project-nexus.piece*)
                if [ -f "$STUB/piece" ]; then cat "$STUB/piece"; exit 0; fi
                case "$ref" in *@sha256:aaaa*) echo app ;; *@sha256:bbbb*) echo frontend ;; *@sha256:cccc*) echo webuk ;; esac ;;
        esac
        ;;
    compose)
        printf 'NEXUS_PREBUILT_FRONTEND=%s\n' "${NEXUS_PREBUILT_FRONTEND:-}" >> "$STUB/compose-env"
        [ -f "$STUB/compose-fails" ] && exit 1
        ;;
    images)
        cat "$STUB/images" 2>/dev/null
        ;;
esac
exit 0
DOCKER
chmod +x "$WORK/bin/docker"
export STUB PATH="$WORK/bin:$PATH"
reset_stub() { rm -f "$STUB"/*; : > "$STUB/calls"; echo "$COMMIT" > "$STUB/revision"; }

# ---------------------------------------------------------------------------
# The real functions, with only the logger and the status file replaced.
# ---------------------------------------------------------------------------
FN="$WORK/fn.sh"
{
    echo 'DEPLOY_DIR="$WORK_DEPLOY"; NEXUS_COLOR=green; DEPLOY_WEBUK="${DEPLOY_WEBUK:-1}"; WEBUK_EXPLICITLY_DISABLED=0'
    echo 'WEBUK_COMPOSE_OVERLAY=compose.webuk.bluegreen.yml; WEBUK_LIVE_MARKER="$WORK_DEPLOY/.webuk-live"'
    echo 'log_err()  { echo "ERR: $*"; }; log_info() { echo "INFO: $*"; }; log_ok() { echo "OK: $*"; }; log_warn() { echo "WARN: $*"; }; log_step() { echo "STEP: $*"; }'
    echo 'phase() { echo "PHASE: $1"; }; write_deploy_status() { :; }; usage() { :; }'
    echo '. "$LIB"'
    for f in parse_flags webuk_enabled enforce_webuk_live_marker compose_files_for_release compose_for_release webuk_port_for_color ports_for_color deploy_candidate free_target_color_ports; do
        sed -n "/^$f() {/,/^}/p" "$ENGINE"
    done
    sed -n '/^BLUE_API_PORT=/,/^GREEN_FRONTEND_PORT=/p; /^BLUE_WEBUK_PORT=/,/^GREEN_WEBUK_PORT=/p' "$ENGINE"
    # What follows the pieces being ready is not under test here.
    for f in wait_for_color optimize_candidate_laravel verify_candidate_images write_candidate_build_version check_candidate_migration_safety run_candidate_migrations verify_candidate_build_version; do
        echo "$f() { :; }"
    done
} > "$FN"
export LIB WORK_DEPLOY="$WORK/deploy"
mkdir -p "$WORK_DEPLOY"; : > "$WORK_DEPLOY/.env"
REL="$WORK/release"; mkdir -p "$REL/react-frontend"
: > "$REL/compose.bluegreen.yml"; : > "$REL/compose.webuk.bluegreen.yml"; : > "$REL/compose.prebuilt.bluegreen.yml"; : > "$REL/CHANGELOG.md"
export NEXUS_PREBUILT_RETRY_SECONDS=0
meminfo() { printf 'MemTotal:       %s kB\nMemFree:          204800 kB\nMemAvailable:   %s kB\n' "$2" "$3" > "$WORK/$1"; echo "$WORK/$1"; }
MEM16="$(meminfo mem16 16371712 9830400)"          # this platform on 16 GB
MEM8="$(meminfo mem8 8131120 2560000)"             # this platform on 8 GB
HELD_BACK="$(meminfo held-back 16371712 2560000)"  # 16 GB, with most of it in use
QUIET8="$(meminfo quiet8 8131120 6144000)"         # a small community on its own 8 GB

# run '<shell code>' — runs it with the real functions loaded, like the engine
# does (errexit on), and returns its output. $? is the exit status.
run() { bash -c "set -euo pipefail; . '$FN'; $1" 2>&1; }

echo "== 1. the list of pieces is checked before anything else =="
check_list() { run "parse_flags deploy --prebuilt-images '$1'; check_image_source; echo ACCEPTED"; }
has "a complete list is accepted" "$(check_list "$GOOD")" ACCEPTED
for case in \
    "an empty list|" \
    "a missing website piece|app@$D_APP,webuk@$D_ACC" \
    "a missing accessible site piece|app@$D_APP,frontend@$D_WEB" \
    "a repeated piece|$GOOD,app@$D_WEB" \
    "an unknown piece|$GOOD,sales@$D_APP" \
    "a name instead of a fingerprint|app:latest,frontend@$D_WEB,webuk@$D_ACC" \
    "a short fingerprint|app@sha256:abc,frontend@$D_WEB,webuk@$D_ACC" \
    "another flag swallowed as the list|--detach" \
    "shell characters|app@$D_APP,frontend@$D_WEB,webuk@$D_ACC;reboot"; do
    label="${case%%|*}"; value="${case#*|}"
    if out="$(check_list "$value")"; then bad "refuses $label" "$out"; else hasnt "refuses $label" "$out" ACCEPTED; fi
done
if out="$(run "parse_flags deploy --prebuilt-images; echo ACCEPTED")"; then bad "refuses the flag with nothing after it" "$out"; else has "refuses the flag with nothing after it, and says why" "$out" "--prebuilt-images"; fi
has "the accessible piece is optional only when that site is left out" \
    "$(DEPLOY_WEBUK=0 run "PREBUILT_IMAGES='app@$D_APP,frontend@$D_WEB'; PREBUILT_REQUESTED=1; DEPLOY_WEBUK=0; check_image_source; echo ACCEPTED")" ACCEPTED
has "without the flag nothing is required" "$(NEXUS_MEMINFO_FILE="$MEM16" run "parse_flags deploy --with-webuk; check_image_source; prebuilt_enabled && echo ON || echo OFF")" OFF
# GitHub's build names a file after its contents with the setting left out. The
# same version with a new setting therefore has the same names, and a browser
# that already has those files never asks for them again.
again() { NEXUS_DEPLOY_SHA="$1" check_list "$GOOD"; }
reset_stub; echo "nexus-react-prod:${COMMIT:0:12}" > "$STUB/on-this-server"
out="$(again $COMMIT)"
has "the same version again: warns that a changed setting will not reach everyone" "$out" "WARN: This version has been on this server before"
has "the same version again: carries on" "$out" ACCEPTED
hasnt "a new version: no warning" "$(again $OTHER)" WARN
hasnt "no version given: no warning" "$(check_list "$GOOD")" WARN

echo "== 2. a good update downloads, checks and names every piece =="
candidate() { run "parse_flags deploy --with-webuk --prebuilt-images '${1:-$GOOD}'; check_image_source; deploy_candidate green '$REL' $COMMIT; echo FINISHED"; }
reset_stub
out="$(NEXUS_MEMINFO_FILE="$MEM8" candidate)"; calls="$(cat "$STUB/calls")"
has "finishes, even on a server with 8 GB" "$out" FINISHED
for d in "$D_APP" "$D_WEB" "$D_ACC"; do has "downloads by exact fingerprint (${d:7:4}…)" "$calls" "$REPO@$d"; done
has "names the API piece as the engine expects"        "$calls" "tag $REPO@$D_APP nexus-php-app:0123456789ab"
has "names the accessible piece as the engine expects" "$calls" "tag $REPO@$D_ACC nexus-webuk:0123456789ab"
has "adds this server's settings to the website piece" "$calls" "-f $REL/compose.prebuilt.bluegreen.yml build --no-cache frontend"
has "the settings step starts from the downloaded website" "$(cat "$STUB/compose-env")" "NEXUS_PREBUILT_FRONTEND=nexus-react-prebuilt:0123456789ab"
hasnt "never builds the API piece here"        "$calls" "build --no-cache app"
hasnt "never tags the raw website as finished" "$calls" "nexus-react-prod:"
has "starts the pieces without building" "$calls" "up -d --no-build app frontend webuk"
hasnt "the settings file is not used to start the pieces" "$(grep ' up -d' "$STUB/calls")" "compose.prebuilt.bluegreen.yml"
has "the log says where the pieces came from" "$out" "GitHub"
last_download="$(grep -n -E "^pull|build --no-cache frontend" "$STUB/calls" | tail -1 | cut -d: -f1)"
first_down="$(grep -n ' down ' "$STUB/calls" | head -1 | cut -d: -f1)"
if [ -n "$first_down" ] && [ "$last_download" -lt "$first_down" ]; then ok "the spare colour is taken down only after every piece is ready"; else bad "the spare colour is taken down only after every piece is ready" "download=$last_download down=$first_down"; fi

echo "== 3. anything wrong stops the update, with the spare colour untouched =="
stopped() { # label, expected words
    local calls; calls="$(cat "$STUB/calls")"
    if [ "$rc" -ne 0 ]; then ok "$1: the update stops"; else bad "$1: the update stops" "$out"; fi
    has "$1: it says why" "$out" "$2"
    hasnt "$1: nothing is built here instead" "$calls" "build --no-cache app"
    hasnt "$1: the spare colour is left alone" "$calls" " down "
    hasnt "$1: nothing is started" "$calls" " up -d"
}
reset_stub; echo 99 > "$STUB/pull-failures"; out="$(NEXUS_MEMINFO_FILE="$MEM16" candidate)"; rc=$?
stopped "download refused" "could not be downloaded"
same "download refused: it tried three times" 3 "$(grep -c '^pull' "$STUB/calls")"
reset_stub; echo "$OTHER" > "$STUB/revision"; out="$(NEXUS_MEMINFO_FILE="$MEM16" candidate)"; rc=$?
stopped "a piece built from another commit" "$OTHER"
reset_stub; : > "$STUB/revision"; out="$(NEXUS_MEMINFO_FILE="$MEM16" candidate)"; rc=$?
stopped "a piece with no commit on it" "commit"
reset_stub; echo webuk > "$STUB/piece"; out="$(NEXUS_MEMINFO_FILE="$MEM16" candidate)"; rc=$?
stopped "the wrong piece under a fingerprint" "webuk"
reset_stub; : > "$STUB/compose-fails"; out="$(NEXUS_MEMINFO_FILE="$MEM16" candidate)"; rc=$?
stopped "the settings step fails" "settings"
reset_stub; echo 2 > "$STUB/pull-failures"; out="$(NEXUS_MEMINFO_FILE="$MEM16" candidate)"; rc=$?
has "a download that works on the third try carries on" "$out" FINISHED

echo "== 4. building here: unchanged when there is room for it, refused when there is not =="
here() { run "parse_flags deploy --with-webuk; check_image_source; deploy_candidate green '$REL' $COMMIT; echo FINISHED"; }
reset_stub; out="$(NEXUS_MEMINFO_FILE="$MEM16" here)"; calls="$(cat "$STUB/calls")"
has "16 GB: builds here exactly as before" "$calls" "build --no-cache app frontend webuk"
hasnt "16 GB: downloads nothing" "$calls" "pull"
has "16 GB: the log says it was built here" "$out" "on this server"
reset_stub; out="$(NEXUS_MEMINFO_FILE="$MEM8" here)"; rc=$?; calls="$(cat "$STUB/calls")"
if [ "$rc" -ne 0 ]; then ok "8 GB: refuses"; else bad "8 GB: refuses" "$out"; fi
has "8 GB: says how much memory is free" "$out" "2500 MB"
hasnt "8 GB: builds nothing" "$calls" "build"
hasnt "8 GB: the spare colour is left alone" "$calls" " down "
# The command it gives for building anyway has to work as printed: the live
# server refuses an update that does not mention the accessible site, and one
# without the commit would build whatever is newest, checked or not.
insist() { grep -oE 'sudo env NEXUS_ALLOW_LOW_MEMORY_BUILD=1 .*' <<<"$1"; }
reset_stub; : > "$WORK_DEPLOY/.webuk-live"
cmd="$(insist "$(NEXUS_DEPLOY_SHA=$COMMIT NEXUS_MEMINFO_FILE="$MEM8" here)")"
has "8 GB: the command for building anyway keeps the exact version" "$cmd" "NEXUS_DEPLOY_SHA=$COMMIT "
has "8 GB: the command for building anyway is accepted as printed" "$(DEPLOY_WEBUK=0 run "parse_flags ${cmd##*bluegreen-deploy.sh }; enforce_webuk_live_marker; echo ACCEPTED")" ACCEPTED
rm -f "$WORK_DEPLOY/.webuk-live"
cmd="$(insist "$(DEPLOY_WEBUK=0 NEXUS_MEMINFO_FILE="$MEM8" run "parse_flags deploy; check_image_source")")"
has "8 GB: it gives that command to an installation without the accessible site too" "$cmd" "bluegreen-deploy.sh deploy"
hasnt "8 GB: without the accessible site, the command does not add it" "$cmd" "webuk"
hasnt "8 GB: with no version given, the command does not make one up" "$cmd" "NEXUS_DEPLOY_SHA"
# Refused while the person who typed it is still looking, not in a log later.
if out="$(NEXUS_MEMINFO_FILE="$MEM8" run "parse_flags deploy --with-webuk; check_image_source; echo WENT-ON")"; then bad "8 GB: refused before the update goes into the background" "$out"; else has "8 GB: refused before the update goes into the background" "$out" "2500 MB"; fi
reset_stub; out="$(NEXUS_MEMINFO_FILE="$MEM16" run "parse_flags deploy --with-webuk; check_image_source; echo STARTED; NEXUS_MEMINFO_FILE='$MEM8'; deploy_candidate green '$REL' $COMMIT; echo FINISHED")"; rc=$?
has "memory runs out after the update has started: it had started" "$out" STARTED
if [ "$rc" -ne 0 ]; then ok "memory runs out after the update has started: refuses right before building"; else bad "memory runs out after the update has started: refuses right before building" "$out"; fi
hasnt "memory runs out after the update has started: the spare colour is left alone" "$(cat "$STUB/calls")" " down "
has "8 GB: a rollback builds nothing, so it is never refused" "$(NEXUS_MEMINFO_FILE="$MEM8" run "parse_flags rollback --with-webuk; check_image_source rollback; echo WENT-ON")" WENT-ON
reset_stub; out="$(NEXUS_MEMINFO_FILE="$HELD_BACK" here)"; rc=$?
if [ "$rc" -ne 0 ]; then ok "16 GB with most of it in use: refuses, because free memory is what counts"; else bad "16 GB with most of it in use: refuses, because free memory is what counts" "$out"; fi
reset_stub; out="$(NEXUS_MEMINFO_FILE="$QUIET8" here)"
has "8 GB with room to spare: another installation builds as before" "$out" FINISHED
reset_stub; out="$(NEXUS_MEMINFO_FILE="$MEM8" NEXUS_ALLOW_LOW_MEMORY_BUILD=1 here)"
has "8 GB: another installation can insist" "$out" FINISHED
reset_stub; out="$(NEXUS_MEMINFO_FILE="$WORK/missing" here)"
has "memory unknown: says so and carries on as before" "$out" "WARN"
has "memory unknown: still builds" "$(cat "$STUB/calls")" "build --no-cache app frontend webuk"

echo "== 5. the engine uses the check, and passes the list on when it detaches =="
if grep -qE '^    deploy\) .*check_image_source; detach_if_requested' "$ENGINE"; then ok "a bad list is refused before the update goes into the background"; else bad "a bad list is refused before the update goes into the background"; fi
detach="$(sed -n '/^detach_if_requested() {/,/^}/p' "$ENGINE")"
has "the list survives going into the background" "$detach" 'child_args+=("--prebuilt-images" "$PREBUILT_IMAGES")'
has "the engine loads the library" "$(cat "$ENGINE")" '. "$SELF_DIR/lib/prebuilt-images.sh"'
if out="$(run "parse_flags rollback --prebuilt-images '$GOOD'; check_image_source rollback")"; then bad "refuses the list on a rollback, which downloads nothing" "$out"; else ok "refuses the list on a rollback, which downloads nothing"; fi

echo "== 6. the temporary names are removed at the end of an update =="
reset_stub
printf '%s@%s\n%s@%s\n' "$REPO" "$D_APP" "$REPO" "$D_WEB" > "$STUB/images"
out="$(DEPLOY_DIR="$WORK_DEPLOY" LOG_FILE="$WORK/log" bash "$PRUNE" 2>&1)"; calls="$(cat "$STUB/calls")"
has "asks Docker for the downloaded names"   "$calls" "$REPO"
has "removes the downloaded names"           "$calls" "rmi $REPO@$D_APP"
has "removes the unfinished website's name"  "$calls" "nexus-react-prebuilt"
hasnt "never forces a removal"               "$calls" "rmi -f"

echo
echo "RESULT: $pass passed, $fail failure(s)"
[ "$fail" -eq 0 ]
