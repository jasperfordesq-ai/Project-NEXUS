#!/usr/bin/env bash
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# THE SEAM of "GitHub builds the images, the server downloads them". The two
# halves have their own tests (github-images.test.mjs on this side,
# test-prebuilt-images-server.sh on the server's). This one runs the REAL
# scripts/deploy.sh from start to its ssh call and hands exactly what it sends
# to the REAL engine's own flag parsing.
#
# Contract pinned here:
#   1. By default the images come from GitHub: the build is asked for after the
#      push, waited for after the checks, and its fingerprints reach the server.
#   2. If GitHub cannot build them, the server is never contacted, and the
#      server is never quietly asked to build them itself.
#   3. --build-on-server is the old way, and has to be typed. A copy of the
#      project that is pushed to another repository still builds on its own
#      server, because it cannot publish to this one's image store.
#   4. deploy.sh, the engine, the workflow and the build script all name the
#      same image store and the same run title.
#
# git, node, ssh and the two check scripts are stubs. Nothing leaves this machine.
#
# Run: bash scripts/test/test-deploy-uses-github-images.sh

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENGINE="$ROOT/scripts/deploy/bluegreen-deploy.sh"
LIB="$ROOT/scripts/deploy/lib/prebuilt-images.sh"
WORKFLOW="$ROOT/.github/workflows/deploy-images.yml"
TOOL="$ROOT/scripts/deploy/github-images.mjs"
BUILDER="$ROOT/scripts/ci/build-deploy-images.sh"
WORK="$(mktemp -d -t nexus-seam-XXXXXX)"
trap 'rm -rf "$WORK"' EXIT

pass=0; fail=0
ok()  { echo "  PASS  $1"; pass=$((pass + 1)); }
bad() { echo "  FAIL  $1"; fail=$((fail + 1)); [ -n "${2:-}" ] && printf '%s\n' "$2" | sed 's/^/          /'; return 0; }
same() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected: $2
got:      $3"; fi; }
has()   { if grep -qF -- "$3" <<<"$2"; then ok "$1"; else bad "$1" "missing: $3
in: $2"; fi; }
hasnt() { if grep -qF -- "$3" <<<"$2"; then bad "$1" "should not contain: $3"; else ok "$1"; fi; }

SHA=0123456789abcdef0123456789abcdef01234567
LINE="app@sha256:$(printf 'a%.0s' {1..64}),frontend@sha256:$(printf 'b%.0s' {1..64}),webuk@sha256:$(printf 'c%.0s' {1..64})"

# A stand-in repository holding the real deploy.sh.
REPO="$WORK/repo"; mkdir -p "$REPO/scripts" "$REPO/.secrets.local" "$WORK/bin"
cp "$ROOT/scripts/deploy.sh" "$REPO/scripts/deploy.sh"
printf 'PROD_SSH_HOST=deploy@stub.invalid\nPROD_SSH_KEY=%s/fake.key\n' "$WORK" > "$REPO/.secrets.local/deploy.env"
for check in predeploy-check predeploy-ci-check; do
    printf '#!/usr/bin/env bash\necho "%s $*" >> "$LOG"\nexit 0\n' "$check" > "$REPO/scripts/$check.sh"
done
cat > "$WORK/bin/git" <<'STUB'
#!/usr/bin/env bash
echo "git $*" >> "$LOG"
case "$*" in
    rev-parse*) echo "$SHA" ;;
    "remote get-url origin") echo "$ORIGIN" ;;
esac
exit 0
STUB
cat > "$WORK/bin/ssh" <<'STUB'
#!/usr/bin/env bash
echo "ssh ${!#}" >> "$LOG"
STUB
cat > "$WORK/bin/node" <<'STUB'
#!/usr/bin/env bash
echo "node $*" >> "$LOG"
# A failing call still prints a good-looking answer: only its exit code says no.
case "$*" in
    *github-images.mjs\ start*) echo "${RUN_ID-777}"; [ -z "${START_FAILS:-}" ] || exit 1 ;;
    *github-images.mjs\ wait*)  printf '%s\n' "$ANSWER"; [ -z "${WAIT_FAILS:-}" ] || exit 1 ;;
esac
exit 0
STUB
chmod +x "$WORK/bin/"*
export SHA LOG="$WORK/log" ANSWER="$LINE" ORIGIN="https://github.com/jasperfordesq-ai/Project-NEXUS.git"
deploy() { : > "$LOG"; PATH="$WORK/bin:$PATH" SKIP_POSTDEPLOY_WATCH=1 bash "$REPO/scripts/deploy.sh" "$@" 2>&1; }
line_of() { grep -n -F -- "$1" "$LOG" | head -1 | cut -d: -f1; }
sent() { grep '^ssh ' "$LOG" | head -1; }

echo "== 1. the default: GitHub builds, the server downloads =="
out="$(deploy)"; rc=$?
same "the deploy is launched" 0 "$rc"
has "asks for this exact commit"    "$(cat "$LOG")" "node scripts/deploy/github-images.mjs start --commit $SHA"
has "waits for the run it was given" "$(cat "$LOG")" "node scripts/deploy/github-images.mjs wait --commit $SHA --run 777"
order="$(line_of 'git push') $(line_of 'github-images.mjs start') $(line_of 'predeploy-ci-check') $(line_of 'github-images.mjs wait') $(line_of 'ssh ')"
same "in this order: push, start building, checks, wait for the images, server" "$order" "$(tr ' ' '\n' <<<"$order" | sort -n | tr '\n' ' ' | sed 's/ $//')"
has "the fingerprints reach the server" "$(sent)" "--prebuilt-images $LINE"
has "the accessible site is still included" "$(sent)" "--with-webuk"

# What deploy.sh sent, given to the engine's own parsing and checks, on a server
# with room to build that has not had this version before.
echo 'MemAvailable:   9830400 kB' > "$WORK/roomy"
flags="$(sent | sed -E 's/.*bluegreen-deploy\.sh (deploy .*)$/\1/')"
engine() { bash -c "
    set -euo pipefail
    DEPLOY_WEBUK=0; WEBUK_EXPLICITLY_DISABLED=0; DETACH=0
    log_err() { echo \"ERR: \$*\"; }; log_warn() { echo \"WARN: \$*\"; }; usage() { :; }
    NEXUS_MEMINFO_FILE='$WORK/roomy'; docker() { return 1; }
    . '$LIB'
    $(sed -n '/^parse_flags() {/,/^}/p; /^webuk_enabled() {/,/^}/p' "$ENGINE")
    parse_flags $1; check_image_source
    prebuilt_enabled && echo \"DOWNLOADS \$PREBUILT_IMAGES detach=\$DETACH\" || echo \"BUILDS HERE detach=\$DETACH\"" 2>&1; }
same "the engine understands exactly what deploy.sh sent" "DOWNLOADS $LINE detach=1" "$(engine "$flags")"

echo "== 2. GitHub cannot build them: stop, and leave the server alone =="
stops() { # label, expected words
    if [ "$rc" -ne 0 ]; then ok "$1: the deploy stops"; else bad "$1: the deploy stops" "$out"; fi
    same "$1: the server is never contacted" "" "$(sent)"
    has "$1: says the live site has not changed" "$out" "Nothing was deployed"
    has "$1: says what the other way is" "$out" "--build-on-server"
}
out="$(START_FAILS=1 deploy)"; rc=$?; stops "the build cannot be started"
hasnt "the build cannot be started: does not spend half an hour on checks first" "$(cat "$LOG")" "predeploy-ci-check"
out="$(WAIT_FAILS=1 deploy)"; rc=$?; stops "the build fails"
out="$(RUN_ID='' deploy)"; rc=$?; stops "no run id comes back"
out="$(ANSWER='' deploy)"; rc=$?;               stops "an empty answer"
out="$(ANSWER='app@sha256:abc' deploy)"; rc=$?; stops "half an answer"
out="$(ANSWER="$LINE"$'\nsecond line' deploy)"; rc=$?; stops "an answer with a second line"
out="$(ANSWER="$LINE; reboot" deploy)"; rc=$?;  stops "an answer with a command in it"

echo "== 3. the old way has to be asked for =="
out="$(deploy --build-on-server)"; rc=$?
same "the deploy is launched" 0 "$rc"
hasnt "GitHub is not asked for images" "$(cat "$LOG")" "github-images.mjs"
hasnt "no list is sent" "$(sent)" "--prebuilt-images"
has "the checks still run" "$(cat "$LOG")" "predeploy-ci-check"
has "it says so" "$out" "on the server"
flags="$(sent | sed -E 's/.*bluegreen-deploy\.sh (deploy .*)$/\1/')"
same "the engine builds on the server" "BUILDS HERE detach=1" "$(engine "$flags")"
out="$(deploy --build-on-sever)"; rc=$?
same "a mistyped flag is refused before anything happens" "2 " "$rc $(grep -E 'push|github-images|^ssh' "$LOG")"
has "the help mentions both ways" "$(deploy --help)" "--build-on-server"
for elsewhere in "https://github.com/someone/their-nexus.git" "https://github.com/jasperfordesq-ai/Project-NEXUS-backup.git"; do
    out="$(ORIGIN="$elsewhere" deploy)"; rc=$?
    same "a copy pushed to ${elsewhere#https://github.com/} builds on its own server, as before" "0 no-images no-list" \
        "$rc $(grep -qF github-images.mjs "$LOG" && echo asked || echo no-images) $(grep -qF -- --prebuilt-images <<<"$(sent)" && echo list || echo no-list)"
    has "it says why" "$out" "not pushed to"
done
out="$(ORIGIN="git@github.com:jasperfordesq-ai/project-nexus" deploy)"
has "the other way of writing this repository's address counts too" "$(sent)" "--prebuilt-images"

echo "== 4. everything names the same things =="
store_lib="$(sed -nE 's/^PREBUILT_REPOSITORY=.*:-([^}]+)\}"$/\1/p' "$LIB")"
same "the server and the build script use one image store" "$store_lib" "$(sed -nE 's/^REPOSITORY=.*:-([^}]+)\}"$/\1/p' "$BUILDER")"
same "the waiting tool uses it too" "$store_lib" "$(sed -nE "s/^export const REPOSITORY = '([^']+)';\$/\\1/p" "$TOOL")"
has "deploy.sh looks for the repository that image store belongs to" "$(cat "$ROOT/scripts/deploy.sh")" "[:/]${store_lib#ghcr.io/}("
has "the tool always asks about this repository, whatever the folder's own settings are" "$(cat "$TOOL")" "GH_REPO: GITHUB_REPO"
if [ -f "$WORKFLOW" ]; then
    workflow="$(tr -d '\r' < "$WORKFLOW")"
    has "the workflow gives its runs the title the tool looks for" "$workflow" 'run-name: Deploy images for ${{ inputs.commit }}'
    has "the tool looks for that title" "$(cat "$TOOL")" '`Deploy images for ${commit}`'
    has "the workflow keeps the result under the name the tool asks for" "$workflow" "name: deploy-images"
    has "the tool asks for that name" "$(cat "$TOOL")" "'--name', 'deploy-images'"
    has "only people who can change the code can start it" "$workflow" "workflow_dispatch:"
    for trigger in 'push:' 'pull_request' 'schedule:' 'workflow_run' 'repository_dispatch'; do
        hasnt "nothing else starts it ($trigger)" "$(sed -n '/^on:/,/^[a-z]*:/p' <<<"$workflow" | tail -n +2)" "$trigger"
    done
    has "it can write images" "$workflow" "packages: write"
    has "it can only read the code" "$workflow" "contents: read"
    same "the commit is never pasted into a script" "" "$(sed -n '/run: |/,/^      - /p; /run: [^|]/p' <<<"$workflow" | grep -F '${{')"
else
    bad "$WORKFLOW exists"
fi

echo
echo "RESULT: $pass passed, $fail failure(s)"
[ "$fail" -eq 0 ]
