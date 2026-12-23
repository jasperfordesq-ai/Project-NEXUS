#!/usr/bin/env bash
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# GitHub builds the website with stand-ins where the server's own settings go
# (Stripe, Turnstile, Sentry and GIPHY keys, two addresses), so no setting is
# ever stored on GitHub. The server puts the real ones in after downloading.
#
# Contract pinned here:
#   1. scripts/deploy/website-settings/fill-settings.sh replaces every stand-in,
#      touches nothing else, never prints a value, and refuses rather than
#      guesses: a blank setting, a value that could break the page, or a website
#      with no stand-ins in it.
#   2. The list of settings is written once, in compose.bluegreen.yml, and the
#      other two places that must repeat it agree with it. A setting missing
#      from one of them would ship a website without it, and nothing would fail.
#   3. The real thing works: Docker runs the step on the production base image,
#      with the builder the server has (classic) and with BuildKit.
#
# Part 3 needs Docker. Without it this test FAILS: "could not run" is not a pass.
#
# Run: bash scripts/test/test-website-settings-fill.sh

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
FILL="$ROOT/scripts/deploy/website-settings/fill-settings.sh"
FILL_DOCKERFILE="$ROOT/scripts/deploy/website-settings/Dockerfile"
WEBSITE_DOCKERFILE="$ROOT/react-frontend/Dockerfile.bluegreen"
COMPOSE="$ROOT/compose.bluegreen.yml"
BUILDER="$ROOT/scripts/ci/build-deploy-images.sh"
WORK="$(mktemp -d -t nexus-fill-XXXXXX)"
trap 'rm -rf "$WORK"' EXIT

pass=0; fail=0
ok()  { echo "  PASS  $1"; pass=$((pass + 1)); }
bad() { echo "  FAIL  $1"; fail=$((fail + 1)); [ -n "${2:-}" ] && printf '%s\n' "$2" | sed 's/^/          /'; return 0; }
same() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected: $2
got:      $3"; fi; }
has()   { if grep -qF -- "$3" <<<"$2"; then ok "$1"; else bad "$1" "missing: $3
in: $2"; fi; }
hasnt() { if grep -qF -- "$3" <<<"$2"; then bad "$1" "should not contain: $3"; else ok "$1"; fi; }

for f in "$FILL" "$FILL_DOCKERFILE" "$BUILDER" "$ROOT/compose.prebuilt.bluegreen.yml"; do
    [ -f "$f" ] || bad "$f exists"
done
[ "$fail" -eq 0 ] || { echo "RESULT: $fail failure(s)"; exit 1; }

C=0123456789ab
new_site() {
    rm -rf "$WORK/site"; mkdir -p "$WORK/site/assets"
    printf 'const a="@@NEXUS:%s:VITE_GIPHY_API_KEY@@",b="@@NEXUS:%s:VITE_SENTRY_DSN@@";f("@@NEXUS:%s:VITE_GIPHY_API_KEY@@")' $C $C $C > "$WORK/site/assets/one.js"
    printf 'g("@@NEXUS:%s:VITE_SENTRY_DSN@@@@NEXUS:%s:VITE_GIPHY_API_KEY@@")\n' $C $C > "$WORK/site/assets/two.js"
    printf 'nothing to fill & \\ | here\n' > "$WORK/site/assets/three.js"
}
fill() { env -i PATH="$PATH" "$@" sh "$FILL" "$WORK/site" 2>&1; }
DSN='https://abc123@o1.ingest.de.sentry.io/42'

echo "== 1. filling in =="
new_site; before="$(cksum < "$WORK/site/assets/three.js")"
if out="$(fill VITE_GIPHY_API_KEY=GiPhY-key_1 VITE_SENTRY_DSN="$DSN")"; then ok "succeeds"; else bad "succeeds" "$out"; fi
same "every stand-in in a file is replaced" "const a=\"GiPhY-key_1\",b=\"$DSN\";f(\"GiPhY-key_1\")" "$(cat "$WORK/site/assets/one.js")"
same "two stand-ins side by side are not confused" "g(\"${DSN}GiPhY-key_1\")" "$(cat "$WORK/site/assets/two.js")"
same "a file with none in it is untouched" "$before" "$(cksum < "$WORK/site/assets/three.js")"
has "names what it filled in" "$out" VITE_GIPHY_API_KEY
hasnt "never prints a value" "$out" "GiPhY-key_1"
hasnt "never prints a value (address)" "$out" "ingest.de"

refuses() { # label, expected words, then the settings
    local label="$1" words="$2" out; shift 2
    new_site; local was; was="$(cat "$WORK/site/assets/"*.js | cksum)"
    if out="$(fill "$@")"; then bad "refuses $label" "$out"; return; fi
    has "refuses $label, and says why" "$out" "$words"
    same "refuses $label: the files are left as they were" "$was" "$(cat "$WORK/site/assets/"*.js | cksum)"
}
refuses "a blank setting"        "VITE_GIPHY_API_KEY is blank"  VITE_GIPHY_API_KEY= VITE_SENTRY_DSN="$DSN"
refuses "a setting nobody gave"  "VITE_SENTRY_DSN is blank"     VITE_GIPHY_API_KEY=k
for nasty in 'a"b' "a'b" 'a\b' 'a`b' 'a$b' 'a<b' 'a b' 'a|b' 'a&b' $'a\nb'; do
    refuses "a value that could break the page ($(printf '%q' "$nasty"))" "VITE_GIPHY_API_KEY" VITE_GIPHY_API_KEY="$nasty" VITE_SENTRY_DSN="$DSN"
done
new_site; rm "$WORK/site/assets/one.js" "$WORK/site/assets/two.js"
if out="$(fill VITE_GIPHY_API_KEY=k VITE_SENTRY_DSN="$DSN")"; then bad "refuses a website with no stand-ins" "$out"; else has "refuses a website with no stand-ins, and says why" "$out" "no stand-ins"; fi
new_site; echo 'x("@@NEXUS:zz:VITE_BROKEN")' > "$WORK/site/assets/four.js"
if out="$(fill VITE_GIPHY_API_KEY=k VITE_SENTRY_DSN="$DSN")"; then bad "refuses a damaged stand-in" "$out"; else has "refuses a damaged stand-in, and says why" "$out" "left"; fi

# The website shows CHANGELOG.md, and a release note may well quote a stand-in.
add_notes() {
    mkdir -p "$1/changelog-data"
    echo 'A setting looks like @@NEXUS:<commit>:VITE_NAME@@ until then.' > "$1/changelog.md"
    printf '{"text":"such as @@NEXUS:%s:VITE_GIPHY_API_KEY@@"}\n' $C > "$1/changelog-data/9.9.9.json"
}
notes() { cat "$1/changelog.md" "$1/changelog-data/9.9.9.json"; }
new_site; add_notes "$WORK/site"; written="$(notes "$WORK/site")"
if out="$(fill VITE_GIPHY_API_KEY=GiPhY-key_1 VITE_SENTRY_DSN="$DSN")"; then ok "release notes may quote a stand-in"; else bad "release notes may quote a stand-in" "$out"; fi
same "release notes that quote one stay as they were written" "$written" "$(notes "$WORK/site")"
new_site; add_notes "$WORK/site"; rm "$WORK/site/assets/one.js" "$WORK/site/assets/two.js"
if out="$(fill VITE_GIPHY_API_KEY=k VITE_SENTRY_DSN="$DSN")"; then bad "a stand-in in the release notes does not count as one in the website" "$out"; else has "a stand-in in the release notes does not count as one in the website" "$out" "no stand-ins"; fi

echo "== 2. the three lists of settings agree =="
args_of() { sed -nE 's/^ARG (VITE_[A-Z0-9_]+)(=.*)?\r?$/\1/p' "$1" | sort; }
in_compose="$(sed -n '/^  frontend:/,/^  queue:/p' "$COMPOSE" | sed -nE 's/^        (VITE_[A-Z0-9_]+):.*$/\1/p' | sort)"
if [ "$(wc -l <<<"$in_compose")" -ge 10 ]; then ok "compose.bluegreen.yml lists the website's settings"; else bad "compose.bluegreen.yml lists the website's settings" "$in_compose"; fi
same "react-frontend/Dockerfile.bluegreen has the same list" "$in_compose" "$(args_of "$WEBSITE_DOCKERFILE")"
same "the settings step has the same list" "$in_compose" "$(args_of "$FILL_DOCKERFILE")"
listed="$(bash "$BUILDER" list-settings)"
fixed="$(sed -n '/^  frontend:/,/^  queue:/p' "$COMPOSE" | sed -nE 's/^        (VITE_[A-Z0-9_]+): [^$]*$/\1/p' | sort)"
same "every setting is either fixed or gets a stand-in" "$in_compose" "$(printf '%s\n%s\n' "$fixed" "$(cut -d' ' -f1 <<<"$listed")" | sort)"
same "no two settings share one .env line" "" "$(cut -d' ' -f2 <<<"$listed" | sort | uniq -d)"

echo "== 3. Docker does it for real =="
if ! docker info >/dev/null 2>&1; then
    bad "Docker is available (it is needed for this part)"
    echo "RESULT: $pass passed, $fail failure(s)"; exit 1
fi
# The tools inside the image are the production image's own, not this machine's.
BASE="$(sed -nE 's/^FROM (nginx:[^ ]+) AS production\r?$/\1/p' "$WEBSITE_DOCKERFILE")"
TAG="filltest-$$"
cleanup_images() { docker rmi "nexus-react-prebuilt:$TAG-damaged" "nexus-react-prebuilt:$TAG" "nexus-react-prod:$TAG" >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup_images EXIT
mkdir -p "$WORK/image"; : > "$WORK/image/site.js"; : > "$WORK/fake.env"; expected=""
while read -r name var; do
    printf '%s="@@NEXUS:%s:%s@@"\n' "$name" "$C" "$name" >> "$WORK/image/site.js"
    printf '%s=value-of.%s\n' "$var" "$var" >> "$WORK/fake.env"
    expected+="$name=\"value-of.$var\""$'\n'
done <<<"$listed"
add_notes "$WORK/image/notes"
printf 'FROM %s\nCOPY site.js /usr/share/nginx/html/assets/site.js\nCOPY notes /usr/share/nginx/html\n' "$BASE" > "$WORK/image/Dockerfile"
if ! docker build -q -t "nexus-react-prebuilt:$TAG" "$WORK/image" >"$WORK/build.log" 2>&1; then
    bad "a pretend website can be built on $BASE" "$(tail -5 "$WORK/build.log")"
fi
for kit in 0 1; do
    label="$([ "$kit" = 1 ] && echo BuildKit || echo "the classic builder, as on the server")"
    docker rmi "nexus-react-prod:$TAG" >/dev/null 2>&1
    if (cd "$ROOT" && DOCKER_BUILDKIT=$kit BUILD_COMMIT="$TAG" NEXUS_COLOR=green NEXUS_ENV_FILE="$WORK/fake.env" \
            NEXUS_PREBUILT_FRONTEND="nexus-react-prebuilt:$TAG" \
            docker compose --env-file "$WORK/fake.env" -p nexus-fill-test \
            -f compose.bluegreen.yml -f compose.prebuilt.bluegreen.yml build --no-cache frontend) >"$WORK/build.log" 2>&1; then
        ok "$label: the step runs"
    else
        bad "$label: the step runs" "$(tail -8 "$WORK/build.log")"
    fi
    # MSYS_NO_PATHCONV: Git Bash on Windows rewrites paths meant for the container.
    got="$(MSYS_NO_PATHCONV=1 docker run --rm --network none --entrypoint cat "nexus-react-prod:$TAG" /usr/share/nginx/html/assets/site.js 2>&1)"
    same "$label: the finished website has this server's settings" "${expected%$'\n'}" "$got"
done
same "the finished website still starts the same way" \
    "$(docker image inspect --format '{{json .Config.Entrypoint}} {{json .Config.Cmd}}' "$BASE" 2>/dev/null || docker image inspect --format '{{json .Config.Entrypoint}} {{json .Config.Cmd}}' "nexus-react-prebuilt:$TAG")" \
    "$(docker image inspect --format '{{json .Config.Entrypoint}} {{json .Config.Cmd}}' "nexus-react-prod:$TAG")"


echo "== 4. GitHub tries the same step before it publishes anything =="
if out="$(bash "$BUILDER" try-settings "nexus-react-prebuilt:$TAG" 2>&1)"; then ok "a good website passes the trial"; else bad "a good website passes the trial" "$out"; fi
printf 'FROM nexus-react-prebuilt:%s\nRUN echo "@@NEXUS:zz:VITE_BROKEN" > /usr/share/nginx/html/assets/damaged.js\n' "$TAG" \
    | docker build -q -t "nexus-react-prebuilt:$TAG-damaged" - >"$WORK/build.log" 2>&1 || bad "a damaged website can be made for this test" "$(tail -5 "$WORK/build.log")"
if out="$(bash "$BUILDER" try-settings "nexus-react-prebuilt:$TAG-damaged" 2>&1)"; then bad "a damaged website fails the trial" "$out"; else has "a damaged website fails the trial, which names the file" "$out" "damaged.js"; fi
has "the trial is one of the checks before publishing" "$(sed -n '/^check_images() {/,/^}/p' "$BUILDER")" 'try_settings "$website"'

echo
echo "RESULT: $pass passed, $fail failure(s)"
[ "$fail" -eq 0 ]
