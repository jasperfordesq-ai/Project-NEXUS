#!/usr/bin/env bash
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# Puts ONE rclone sign-in into the server's rclone.conf and leaves every other
# one as it is. Run on the server, as root, by the setup-rclone-*.sh scripts:
#
#   sudo bash install-rclone-remote.sh NAME FILE
#
# FILE holds only the [NAME] section. It contains a token, so it is deleted
# whether or not this succeeds. The config is replaced in one move, so a failure
# leaves the old one intact.
# Tests: scripts/test/test-backup-setup-contract.sh

set -euo pipefail
umask 077

NAME="${1:?usage: install-rclone-remote.sh NAME FILE}"
SRC="${2:?usage: install-rclone-remote.sh NAME FILE}"
RCLONE_CONF="${RCLONE_CONF:-/root/.config/rclone/rclone.conf}"

NEW=""
trap 'rm -f "$SRC" ${NEW:+"$NEW"}' EXIT

[[ "$NAME" =~ ^[a-z]+$ ]] || { echo "ERROR: bad remote name" >&2; exit 1; }
[ "$(grep '^\[' "$SRC" | tr -d '\r')" = "[$NAME]" ] \
    || { echo "ERROR: the uploaded file must hold exactly one section, [$NAME]" >&2; exit 1; }

mkdir -p "$(dirname "$RCLONE_CONF")"
NEW="$(mktemp "$(dirname "$RCLONE_CONF")/.rclone.conf.XXXXXX")"
if [ -f "$RCLONE_CONF" ]; then
    awk -v s="[$NAME]" '/^\[/ { skip = ($0 == s) } !skip' "$RCLONE_CONF" > "$NEW"
fi
{ echo; tr -d '\r' < "$SRC"; } >> "$NEW"
chmod 600 "$NEW"
mv "$NEW" "$RCLONE_CONF"
NEW=""
echo "✓ '$NAME' sign-in installed; sign-ins now on this server: $(grep '^\[' "$RCLONE_CONF" | tr -d '[]' | paste -sd' ' -)"
