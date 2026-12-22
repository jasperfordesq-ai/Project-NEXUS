#!/usr/bin/env bash
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# Run this on your LOCAL Windows machine (Git Bash), from the project root:
#   bash scripts/setup-rclone-onedrive.sh
#
# Connects the nightly backup to a work or school OneDrive. A browser opens;
# sign in and accept. The script then writes, reads and deletes one small test
# file, and adds the sign-in to the production server beside the Google Drive
# one. No password passes through it, and nothing is left on this computer.
#
# rclone gets the signed-in person's own OneDrive files only (Files.ReadWrite),
# not other people's files or sites. Microsoft has no "only files rclone made"
# permission like Google's drive.file, so the server's token CAN reach that
# person's other OneDrive files. The backup scripts only use nexus-backups/.
#
# Run it again if the backup alert says OneDrive failed: a changed Microsoft
# password, or signing out everywhere, ends the old sign-in.

set -euo pipefail
umask 077

# Parsed, NOT sourced: see setup-rclone-local.sh.
DEPLOY_ENV="$(dirname "$0")/../.secrets.local/deploy.env"
if [ -f "$DEPLOY_ENV" ]; then
    : "${PROD_SSH_HOST:=$(grep -m1 '^PROD_SSH_HOST=' "$DEPLOY_ENV" | cut -d= -f2- | tr -d "\"'\r")}"
    : "${PROD_SSH_KEY:=$(grep -m1 '^PROD_SSH_KEY=' "$DEPLOY_ENV" | cut -d= -f2- | tr -d "\"'\r")}"
fi
if [ -n "${PROD_SSH_KEY:-}" ] && command -v cygpath >/dev/null 2>&1; then
    PROD_SSH_KEY="$(cygpath -u "$PROD_SSH_KEY")"
fi
fail() { echo "✗ ERROR: $1" >&2; exit 1; }
[ -n "${PROD_SSH_HOST:-}" ] && [ -n "${PROD_SSH_KEY:-}" ] \
    || fail "PROD_SSH_HOST and PROD_SSH_KEY must be set (.secrets.local/deploy.env)"
command -v rclone >/dev/null 2>&1 || fail "rclone is not installed (winget install Rclone.Rclone, then a new terminal)"

NAME="onedrive"
FOLDER="nexus-backups"

# A throwaway config: the token never enters this computer's own rclone.conf.
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
export RCLONE_CONFIG="$WORK/rclone.conf"
if command -v cygpath >/dev/null 2>&1; then RCLONE_CONFIG="$(cygpath -w "$RCLONE_CONFIG")"; fi

echo "→ Opening the browser. Sign in to Microsoft as the person whose OneDrive holds the backups, and accept."
# Output is dropped: rclone prints the finished config, token included.
rclone config create "$NAME" onedrive region=global \
    access_scopes="Files.ReadWrite offline_access" >/dev/null \
    || fail "the Microsoft sign-in was not completed"

rclone config show "$NAME" | tr -d '\r' > "$WORK/remote.conf"
grep -q '^token = ' "$WORK/remote.conf" || fail "Microsoft returned no sign-in"
grep -q '^drive_type = business$' "$WORK/remote.conf" \
    || fail "that is a personal Microsoft account, not the organisation's OneDrive — run this again and pick the work account"

echo "→ Testing: write, read back and delete one small file in $FOLDER/"
PROBE="connection-test-$(date +%s).txt"
echo "NEXUS backup connection test" | rclone rcat "$NAME:$FOLDER/$PROBE" || fail "could not write to OneDrive"
[ "$(rclone cat "$NAME:$FOLDER/$PROBE" | tr -d '\r')" = "NEXUS backup connection test" ] || fail "the test file did not read back correctly"
rclone deletefile "$NAME:$FOLDER/$PROBE" --onedrive-hard-delete || fail "could not delete the test file"
rclone about "$NAME:" || true
rclone config show "$NAME" | tr -d '\r' > "$WORK/remote.conf"   # the token may have been renewed

echo "→ Adding the sign-in to the production server"
SSH=(-i "$PROD_SSH_KEY")
REMOTE_TMP="$(ssh "${SSH[@]}" "$PROD_SSH_HOST" 'mktemp -d')"
scp -q -p "${SSH[@]}" "$WORK/remote.conf" "${PROD_SSH_HOST}:${REMOTE_TMP}/remote.conf"
scp -q "${SSH[@]}" "$(dirname "$0")/install-rclone-remote.sh" "${PROD_SSH_HOST}:${REMOTE_TMP}/"
ssh "${SSH[@]}" -o RequestTTY=force "$PROD_SSH_HOST" \
    "sudo bash ${REMOTE_TMP}/install-rclone-remote.sh $NAME ${REMOTE_TMP}/remote.conf; rc=\$?; rm -rf ${REMOTE_TMP}; exit \$rc" \
    || fail "could not add the sign-in to the server"
ssh "${SSH[@]}" -o RequestTTY=force "$PROD_SSH_HOST" \
    "sudo rclone lsd $NAME: >/dev/null && sudo rclone lsd gdrive: >/dev/null" \
    || fail "the server could not reach both OneDrive and Google Drive with its sign-ins"
echo "✓ The server can reach OneDrive and Google Drive. Tonight's backup uses OneDrive once this version is deployed."
