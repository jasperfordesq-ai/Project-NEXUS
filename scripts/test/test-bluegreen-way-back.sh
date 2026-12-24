#!/usr/bin/env bash
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# The way back to the version before: from the update that has to leave it
# usable, to the rollback that uses it.
#
# Contract pinned here:
#   1. An update keeps the release folder of the version it replaces, however
#      many commits it brings. A rollback starts the background jobs from that
#      folder. On 24 Dec 2026 an update of 27 commits had removed it.
#   2. `rollback` works exactly as the guides print it, also while the
#      accessible site is live, and makes a missing release folder again itself.
#   3. If the old version's files cannot be had, the rollback stops BEFORE it
#      touches the live version's background jobs.
#   4. Whatever goes wrong after those jobs were stopped, in an update or in a
#      rollback, the live version gets its traffic and its jobs back. If even
#      that fails, the script says so. Once the switch is complete, nothing
#      undoes it any more.
#
# Runs the real script from start to end on a pretend server: real git in a temp
# directory, but a docker and a curl that only act the part. No network.
#
# Run: bash scripts/test/test-bluegreen-way-back.sh

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d -t nexus-way-back-XXXXXX)"
trap 'rm -rf "$WORK"' EXIT

pass=0; fail=0
ok()   { echo "  PASS  $1"; pass=$((pass + 1)); }
bad()  { echo "  FAIL  $1"; fail=$((fail + 1)); }
same() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (expected: $2, got: $3)"; fi; }
show_output() { sed 's/\x1b\[[0-9;]*m//g' "$WORK/out" | tail -n "${1:-12}" | sed 's/^/          /'; }

SERVER="$WORK/opt/nexus-php"          # the script looks for ../nexus-releases
RELEASES="$WORK/opt/nexus-releases"
export BOX="$WORK/box"                # one file per container, holding its state
export VERSIONS="$WORK/versions"      # which commit each colour serves
export TROUBLE="$WORK/trouble"        # a file here makes that step go wrong
export ROUTES="$WORK/routes.conf"     # what the web server is told
export LOADED="$WORK/routes.loaded"   # what it has read, so where visitors really go
export OUT="$WORK/out"
export CALLS="$WORK/docker-calls"
export LOCK="$SERVER/.deploy.lock"    # holds the running script's process id
mkdir -p "$WORK/bin" "$WORK/opt"

# ---------------------------------------------------------------------------
# A docker that remembers which containers run, and a curl that answers for them.
# ---------------------------------------------------------------------------
cat > "$WORK/bin/docker" <<'DOCKER'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CALLS"
last="${!#}"
case "$1" in
    ps)
        for f in "$BOX"/*; do
            [ -e "$f" ] || continue
            if [ "$2" = "-a" ] || [ "$(cat "$f")" = "running" ]; then basename "$f"; fi
        done ;;
    inspect)
        [ -f "$BOX/$last" ] || exit 1
        if [ -e "$TROUBLE/unhealthy" ] && [[ "$last" = *php-app ]]; then echo unhealthy
        elif [ "$(cat "$BOX/$last")" = "running" ]; then echo healthy; else echo exited; fi ;;
    start)
        shift
        if [ -e "$TROUBLE/start-again" ]; then echo "cannot start $last" >&2; exit 1; fi
        for name in "$@"; do [ -f "$BOX/$name" ] || exit 1; echo running > "$BOX/$name"
            # Docker calls this a success, and then the stop still under way ends it.
            if [ -e "$TROUBLE/stopping-$name" ]; then echo exited > "$BOX/$name"; fi
        done
        if [ -e "$TROUBLE/interrupt-again" ]; then kill -TERM "$(cat "$LOCK")"; fi ;;
    stop)
        if [ -e "$TROUBLE/interrupt-the-stop" ]; then    # the client dies, the stop goes on
            rm "$TROUBLE/interrupt-the-stop"; : > "$TROUBLE/stopping-$last"
            kill -TERM "$(cat "$LOCK")"; exit 1
        fi
        rm -f "$TROUBLE/stopping-$last"
        if [ -f "$BOX/$last" ]; then echo exited > "$BOX/$last"; fi ;;
    rm)
        rm -f "$BOX/$last" ;;
    exec)
        case "$*" in
            *horizon:terminate*) echo exited > "$BOX/$2" ;;
            *sitemap:generate*) if [ -e "$TROUBLE/interrupt-when-done" ]; then kill -TERM "$(cat "$LOCK")"; fi ;;
        esac ;;
    compose)
        shift
        files=(); action=""; services=()
        while [ "$#" -gt 0 ]; do
            case "$1" in
                -f) files+=("$2"); shift ;;
                --env-file|-p) shift ;;
                -*) ;;
                *) if [ -z "$action" ]; then action="$1"; else services+=("$1"); fi ;;
            esac
            shift
        done
        for f in "${files[@]}"; do
            [ -f "$f" ] || { echo "open $f: no such file or directory" >&2; exit 1; }
        done
        case "$action" in
            down) rm -f "$BOX/nexus-$NEXUS_COLOR-"* ;;
            up)
                for s in "${services[@]}"; do
                    if [ -e "$TROUBLE/start-$s" ]; then echo "cannot start $s" >&2; exit 1; fi
                    case "$s" in
                        app) name=php-app; basename "$(dirname "${files[0]}")" > "$VERSIONS/$NEXUS_COLOR" ;;
                        frontend) name=react ;;
                        queue|scheduler) name="php-$s" ;;
                        *) name="$s" ;;
                    esac
                    echo running > "$BOX/nexus-$NEXUS_COLOR-$name"
                    if [ -e "$TROUBLE/$s-dies" ]; then echo exited > "$BOX/nexus-$NEXUS_COLOR-$name"; fi
                    if [ -e "$TROUBLE/interrupt-at-$s" ]; then kill -TERM "$(cat "$LOCK")"; fi
                done ;;
        esac ;;
esac
exit 0
DOCKER

cat > "$WORK/bin/curl" <<'CURL'
#!/usr/bin/env bash
url=""; out=""; code=""
while [ "$#" -gt 0 ]; do
    case "$1" in
        -o) out="$2"; shift ;;
        -w) code="200"; shift ;;
        -H|-X|--data) shift ;;
        http*) url="$1" ;;
    esac
    shift
done
case "$url" in
    http://127.0.0.1:8090/*|http://127.0.0.1:3000/*|http://127.0.0.1:3500/*) color=blue ;;
    http://127.0.0.1:*) color=green ;;
    *)  # a public address: whatever the web server points at
        if [ -e "$TROUBLE/public" ]; then exit 22; fi
        if [ -e "$TROUBLE/public-website" ] && [ "$url" = "https://app.project-nexus.ie/" ]; then exit 22; fi
        if [ -e "$TROUBLE/public-up" ] && [[ "$url" = */up ]]; then exit 22; fi
        if [ -e "$TROUBLE/interrupt-after-switch" ]; then kill -TERM "$(cat "$LOCK")"; fi
        if grep -q '^Define NEXUS_API_PORT 8090' "$LOADED"; then color=blue; else color=green; fi
        case "$url" in *accessible*) grep -q '^Define NEXUS_WEBUK_PORT' "$LOADED" || exit 22 ;; esac ;;
esac
[ "$(cat "$BOX/nexus-$color-php-app" 2>/dev/null)" = "running" ] || exit 7
case "$url" in
    */version.php*) body="{\"commit\": \"$(cat "$VERSIONS/$color")\"}" ;;
    */tenant/bootstrap) body='{"slug":"hour-timebank"}' ;;
    */auth-challenge) body='{"challenge_id":"x"}' ;;
    */accessible/) body='<p class="govuk-body">' ;;
    */version*) body="{\"service\":\"nexus-webuk\",\"color\":\"$color\"}" ;;
    */health|*/up) body=OK ;;
    *) body='<div id="root"></div>' ;;
esac
if [ -n "$out" ]; then printf '%s' "$body" > "$out"; else printf '%s' "$body"; fi
printf '%s' "$code"
CURL
# The clean-up after an interruption asks for the time first: a second Ctrl+C then.
cat > "$WORK/bin/date" <<'DATE'
#!/usr/bin/env bash
if [ -e "$TROUBLE/interrupt-twice" ] && grep -q 'received signal' "$OUT"; then kill -TERM "$(cat "$LOCK")"; fi
exec /usr/bin/env -i PATH=/usr/bin:/bin date "$@"
DATE
cat > "$WORK/bin/web-server" <<'WEB'
#!/usr/bin/env bash
if [ "$1" = "reload" ]; then cp "$ROUTES" "$LOADED"; fi
if [ -e "$TROUBLE/interrupt-at-web-$1" ]; then kill -TERM "$(cat "$LOCK")"; fi
[ ! -e "$TROUBLE/web-server" ]
WEB
chmod +x "$WORK"/bin/*

# ---------------------------------------------------------------------------
# The server: the real script and its libraries in a clone of a small project.
# Steps that have tests of their own are replaced by ones that do nothing.
# ---------------------------------------------------------------------------
git init -q --bare "$WORK/origin.git"
git clone -q "$WORK/origin.git" "$WORK/author" 2>/dev/null
git -C "$WORK/author" config user.email t@example.test
git -C "$WORK/author" config user.name t
git -C "$WORK/author" config commit.gpgsign false
git -C "$WORK/author" checkout -q -b main
publish() { # one more commit on main; prints it
    (
        cd "$WORK/author" || exit 1
        mkdir -p react-frontend
        echo "$1" | tee react-frontend/x compose.bluegreen.yml compose.webuk.bluegreen.yml > Dockerfile.bluegreen
        git add . && git commit -q -m "$1" && git push -q origin main && git rev-parse HEAD
    )
}
OLDER="$(publish older)"
BEFORE="$(publish before)"
git clone -q --branch main "$WORK/origin.git" "$SERVER" 2>/dev/null
for n in 1 2 3 4; do publish "change $n" >/dev/null; done
NEW="$(publish new)"

mkdir -p "$SERVER/scripts/deploy/phases"
cp -r "$ROOT/scripts/deploy/bluegreen-deploy.sh" "$ROOT/scripts/deploy/lib" "$SERVER/scripts/deploy/"
# Do not wait three minutes for a pretend container that will never come.
sed -i 's/SECONDS + 180/SECONDS + 4/' "$SERVER/scripts/deploy/bluegreen-deploy.sh"
echo 'validate_required_env_vars() { :; }; secure_env_file_permissions() { :; }; secure_redis_eviction_policy() { :; }
validate_dockerfiles() { :; }; ensure_clamav_scanner() { :; }' > "$SERVER/scripts/deploy/phases/validate-env.sh"
for step in verify-images write-build-version check-migration-safety prune-images; do
    echo 'exit 0' > "$SERVER/scripts/deploy/phases/$step.sh"
done
: > "$SERVER/.env"
: > "$SERVER/.webuk-live"             # the accessible site is live, as on the real server

folder() { [ -d "$RELEASES/$1/.git" ] || [ -f "$RELEASES/$1/.git" ] || git -C "$SERVER" worktree add -q --detach "$RELEASES/$1" "$1"; }
colour() { # colour <name> <commit> <running|exited>: a colour on the server, and the state of its jobs
    local name
    for name in php-app react webuk; do echo running > "$BOX/nexus-$1-$name"; done
    for name in php-queue php-scheduler; do echo "$3" > "$BOX/nexus-$1-$name"; done
    echo "$2" > "$VERSIONS/$1"
    echo "$2|$RELEASES/$2" > "$SERVER/.bluegreen-$1-release"
    folder "$2"
}
live() { # live <colour>: gets the visitors
    local ports=(8190 3400 3600)
    if [ "$1" = "blue" ]; then ports=(8090 3000 3500); fi
    printf 'Define NEXUS_API_PORT %s\nDefine NEXUS_FRONTEND_PORT %s\nDefine NEXUS_WEBUK_PORT %s\n' "${ports[@]}" | tee "$ROUTES" > "$LOADED"
    echo "$1" > "$SERVER/.bluegreen-active"
}
clean_slate() {
    rm -rf "$BOX" "$TROUBLE" "$VERSIONS" "$RELEASES" "$SERVER"/.bluegreen-*
    mkdir -p "$BOX" "$TROUBLE" "$VERSIONS" "$RELEASES"
    git -C "$SERVER" worktree prune
}
before_update() { clean_slate; colour green "$OLDER" exited;  colour blue "$BEFORE" running; live blue; }
after_update()  { clean_slate; colour blue  "$BEFORE" exited; colour green "$NEW" running;   live green; }

run() { # the real script, on the pretend server
    : > "$CALLS"
    (
        cd "$SERVER" || exit 99
        unset NEXUS_DEPLOY_SHA NEXUS_DEPLOY_WEBUK
        export PATH="$WORK/bin:$PATH" NEXUS_STATE_DIR="$WORK/state" NEXUS_ALLOW_LOW_MEMORY_BUILD=1
        export NEXUS_APACHE_ROUTES_FILE="$ROUTES" NEXUS_APACHE_RELOAD="$WORK/bin/web-server reload"
        export NEXUS_APACHE_CONFIGTEST="$WORK/bin/web-server test"
        exec bash scripts/deploy/bluegreen-deploy.sh "$@"
    ) > "$WORK/out" 2>&1
}
update()   { run deploy --with-webuk --no-migrate --skip-prerender; }
rollback() { run rollback; }          # exactly as the guides print it

jobs_of()  { echo "$(cat "$BOX/nexus-$1-php-queue" 2>/dev/null || echo none)/$(cat "$BOX/nexus-$1-php-scheduler" 2>/dev/null || echo none)"; }
traffic()  {
    if ! cmp -s "$ROUTES" "$LOADED"; then
        if grep -v '^#' "$ROUTES" | cmp -s - <(grep -v '^#' "$LOADED"); then :; else echo "the file says one thing, the web server another:"; fi
    fi
    if grep -q '^Define NEXUS_API_PORT 8090' "$LOADED"; then echo blue; else echo green; fi
}
has_folder() { if [ -f "$RELEASES/$1/compose.bluegreen.yml" ]; then echo there; else echo gone; fi; }

echo "== 1. An update of five commits leaves the version before usable =="
before_update
update; same "the update succeeds" 0 "$?"
same "visitors get the new version"                "green"           "$(traffic)"
same "the new version's jobs run"                  "running/running" "$(jobs_of green)"
same "the folder of the version before is kept"    "there"           "$(has_folder "$BEFORE")"
same "the folder of the new version is kept"       "there"           "$(has_folder "$NEW")"
same "a folder no colour uses any more is removed" "gone"            "$(has_folder "$OLDER")"

echo "== 2. Then go back, with the command as printed in the guides =="
rollback; same "the rollback succeeds" 0 "$?"
same "visitors get the old version"        "blue"            "$(traffic)"
same "the old version's jobs run"          "running/running" "$(jobs_of blue)"
same "the new version's jobs are stopped"  "exited/exited"   "$(jobs_of green)"
same "the accessible site is still routed" "Define NEXUS_WEBUK_PORT 3500" "$(grep NEXUS_WEBUK_PORT "$ROUTES")"

echo "== 3. The folder is gone: the rollback makes it again =="
after_update; rm -rf "${RELEASES:?}/$BEFORE"
rollback; same "the rollback succeeds" 0 "$?"
same "the old version's jobs run" "running/running" "$(jobs_of blue)"
same "the folder holds the old version" "$BEFORE" "$(git -C "$RELEASES/$BEFORE" rev-parse HEAD 2>/dev/null)"

echo "== 4. The old version cannot be had: the rollback refuses and touches nothing =="
MISSING=ffffffffffffffffffffffffffffffffffffffff
for reason in "its files are gone for good" "a failed update has taken its place"; do
    after_update
    case "$reason" in
        "its files"*) echo "$MISSING|$RELEASES/$MISSING" > "$SERVER/.bluegreen-blue-release"; echo "$MISSING" > "$VERSIONS/blue" ;;
        *)            echo "$MISSING" > "$VERSIONS/blue" ;;
    esac
    rollback; if [ "$?" -ne 0 ]; then ok "$reason: refused"; else bad "$reason: refused"; fi
    same "$reason: the live version's jobs were never stopped" "" \
        "$(grep -E '^(stop|exec|update) .*nexus-green-php-(queue|scheduler)' "$CALLS")"
    same "$reason: visitors stay on the live version" "green" "$(traffic)"
    if grep -q "Nothing was changed" "$WORK/out"; then ok "$reason: and says that nothing was changed"
    else bad "$reason: and says that nothing was changed"; show_output 6; fi
done

after_update; : > "$TROUBLE/unhealthy"
rollback; if [ "$?" -ne 0 ]; then ok "it is unhealthy: refused"; else bad "it is unhealthy: refused"; fi
same "it is unhealthy: the live version's jobs were never stopped" "" \
    "$(grep -E '^(stop|exec|update) .*nexus-green-php-(queue|scheduler)' "$CALLS")"

echo "== 5. Something goes wrong on the way: the live version gets everything back =="
for action in update rollback; do
    for trouble in start-queue queue-dies interrupt-at-queue web-server interrupt-at-web-test interrupt-at-web-reload public public-website public-up interrupt-after-switch start-scheduler scheduler-dies; do
        if [ "$action" = "update" ]; then before_update; from=blue; to=green; else after_update; from=green; to=blue; fi
        : > "$TROUBLE/$trouble"
        "$action"; code=$?
        got="visitors on $(traffic), its jobs $(jobs_of "$from")"
        if [ "$code" -eq 0 ]; then got="reported success, $got"; fi
        case "$(jobs_of "$to")" in *running*) got="$got, and jobs of the other version too" ;; esac
        # deploy.sh waits for this word; anything else would keep it waiting.
        if ! grep -qx 'status=failed' "$SERVER/.bluegreen-status"; then got="$got, not recorded as failed"; fi
        same "$action, trouble at '$trouble'" "visitors on $from, its jobs running/running" "$got"
        if [ "$got" != "visitors on $from, its jobs running/running" ]; then show_output 6; fi
    done
done

before_update; : > "$TROUBLE/start-queue"
update
same "a job that cannot start is not waited for" 0 "$(grep -cE '^inspect .*nexus-green-php-queue' "$CALLS")"

echo "== 6. Interrupted, and again while putting things back =="
after_update; : > "$TROUBLE/interrupt-at-queue"; : > "$TROUBLE/interrupt-again"
rollback
same "the live version still gets both its jobs back" "running/running" "$(jobs_of green)"

after_update; : > "$TROUBLE/interrupt-at-queue"; : > "$TROUBLE/interrupt-twice"
rollback
same "also when the second time comes before that has begun" "running/running" "$(jobs_of green)"
after_update; : > "$TROUBLE/interrupt-the-stop"
rollback
same "also when a job was still being stopped" "running/running" "$(jobs_of green)"

echo "== 7. The live version's jobs do not start again: the script says so =="
after_update; : > "$TROUBLE/web-server"; : > "$TROUBLE/start-again"
rollback
same "both jobs are named, with the command that starts them" 2 \
    "$(grep -cE 'NOT running.*sudo docker start nexus-green-php-(queue|scheduler)' "$WORK/out")"
same "and nothing claims that they were started" 0 "$(grep -c 'Existing workers restarted' "$WORK/out")"

echo "== 8. Interrupted when the switch is complete: it stays =="
for action in update rollback; do
    if [ "$action" = "update" ]; then before_update; from=blue; to=green; else after_update; from=green; to=blue; fi
    : > "$TROUBLE/interrupt-when-done"
    "$action"
    same "$action: visitors and jobs stay where they are now" "$to running/running, $from exited/exited" \
        "$(traffic) $(jobs_of "$to"), $from $(jobs_of "$from")"
    if [ "$action" = "update" ]; then
        same "$action: the new version is on record, so its folder is safe" "$NEW" "$(cut -d'|' -f1 "$SERVER/.bluegreen-green-release")"
    fi
done

echo "== 9. Nothing on record: no folder is removed =="
before_update; rm -f "$SERVER"/.bluegreen-*-release
eval "$(sed -n '/^prune_release_worktrees() {/,/^}/p; /^read_color_release() {/,/^}/p; /^color_release_file() {/,/^}/p' "$ROOT/scripts/deploy/bluegreen-deploy.sh")"
( DEPLOY_DIR="$SERVER"; RELEASES_DIR="$RELEASES"; log_info() { :; }; set -e; prune_release_worktrees ) 2>/dev/null
same "both folders are still there" "there there" "$(has_folder "$OLDER") $(has_folder "$BEFORE")"

echo ""
echo "RESULT: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
