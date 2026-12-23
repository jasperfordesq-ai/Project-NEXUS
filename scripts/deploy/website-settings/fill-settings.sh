#!/bin/sh
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# Puts this server's own settings into a website that GitHub built.
#
# GitHub builds the website with a stand-in where each setting goes:
#
#     @@NEXUS:0123456789ab:VITE_GIPHY_API_KEY@@
#
# so no key or address is ever stored on GitHub. This swaps every stand-in for
# the value of the variable it names. The commit is part of the stand-in so
# that a file holding a setting gets a new name with every release; browsers
# keep these files for a year, and would otherwise go on using an old key.
#
# 🔴 It refuses instead of guessing. The build has already removed the code for
# "this setting is blank", so filling in a blank would ship a page that behaves
# in a way no build ever would. Nothing is changed unless everything is fine.
#
# Usage: fill-settings.sh <folder>. Never prints a value.
# Tests: scripts/test/test-website-settings-fill.sh.

set -eu
LC_ALL=C
export LC_ALL

dir="${1:?usage: fill-settings.sh <folder>}"
mark='@@NEXUS:'
shape='@@NEXUS:[0-9a-f]{12}:VITE_[A-Z0-9_]+@@'

# Every file except the release notes, which may quote a stand-in. (find, because
# the grep in the website's image cannot leave files out.)
in_site() { find "$dir" -type f ! -name changelog.md ! -path '*/changelog-data/*' -exec "$@" {} + || true; }

files="$(in_site grep -lF "$mark")"
if [ -z "$files" ]; then
    echo "REFUSED: this website has no stand-ins in it, so it was not built for this step." >&2
    exit 1
fi

script=''
names=''
problems=0
for standin in $(in_site grep -hoE "$shape" | sort -u); do
    name="${standin#"$mark"????????????:}"
    name="${name%@@}"
    value="$(printenv "$name" || true)"
    case "$value" in
        '')
            echo "REFUSED: $name is blank. Fill it in on this server, or build on the server instead." >&2
            problems=1 ;;
        *[!A-Za-z0-9._:/@=+,~%-]*)
            echo "REFUSED: $name contains a character that could break the page." >&2
            problems=1 ;;
        *)
            script="${script}s|${standin}|${value}|g;"
            names="$names $name" ;;
    esac
done
[ "$problems" -eq 0 ] || exit 1

echo "$files" | while IFS= read -r file; do
    sed -i "$script" "$file"
done

left="$(in_site grep -lF "$mark")"
if [ -n "$left" ]; then
    echo "$left" >&2
    echo "REFUSED: the files above still have a stand-in left in them." >&2
    exit 1
fi
echo "Filled in:$names"
