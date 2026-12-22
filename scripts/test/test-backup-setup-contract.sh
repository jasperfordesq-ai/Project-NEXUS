#!/usr/bin/env bash
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# F-123: contract checks on the two interactive Google Drive setup scripts,
# which cannot be run end to end in CI (browser sign-in, ssh to production).
#
#   setup-rclone-local.sh  — must request the narrow `drive.file` scope (only
#                            files rclone itself creates), never full `drive`,
#                            and must send the server ONLY the backup remote's
#                            section, not the whole local rclone.conf.
#   setup-rclone-gdrive.sh — must not install anything by piping a download
#                            into a shell; rclone and age come from apt.
#
# Plain bash + grep; runs anywhere:  bash scripts/test/test-backup-setup-contract.sh

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOCAL="$REPO_ROOT/scripts/setup-rclone-local.sh"
SERVER="$REPO_ROOT/scripts/setup-rclone-gdrive.sh"
FAILURES=0
pass() { echo "  ok   $1"; }
failt() { echo "  FAIL $1" >&2; FAILURES=$((FAILURES + 1)); }

code() { grep -v '^[[:space:]]*#' "$1"; }   # ignore comment lines
# Read each script once into a variable and grep a here-string. `code | grep -q`
# under pipefail is unsafe: grep -q exits on the first match, the producer gets
# SIGPIPE, the pipeline "fails", and a "must be absent" check then passes
# exactly when the forbidden text IS present.
LOCAL_CODE="$(code "$LOCAL")"
SERVER_CODE="$(code "$SERVER")"

if grep -qE 'rclone config create .*scope=drive\.file( |$)' <<<"$LOCAL_CODE"; then
    pass "local setup creates the remote with scope=drive.file"
else
    failt "local setup does not request scope=drive.file"
fi
if grep -qE 'scope=drive([^.]|$)' <<<"$LOCAL_CODE"; then
    failt "local setup still requests full-Drive scope=drive"
else
    pass "no full-Drive scope requested"
fi
if grep -qiE 'full access' <<<"$LOCAL_CODE"; then
    failt "interactive fallback still tells the operator to choose full access"
else
    pass "interactive fallback no longer says 'full access'"
fi
if grep -qE 'scp .*"\$RCLONE_CONF"' <<<"$LOCAL_CODE"; then
    failt "local setup uploads the whole rclone.conf (every remote's token)"
else
    pass "whole rclone.conf is not uploaded"
fi
if grep -qE 'rclone config show "\$\{?REMOTE_NAME\}?"' <<<"$LOCAL_CODE"; then
    pass "only the backup remote's section is extracted for upload"
else
    failt "backup remote's section is not extracted with rclone config show"
fi

if grep -qE '(curl|wget)[^|]*\|[[:space:]]*(sudo[[:space:]]+)?(ba|z)?sh' <<<"$SERVER_CODE"; then
    failt "server setup still pipes a download into a shell"
else
    pass "no curl|bash in server setup"
fi
if grep -qE 'apt-get install -y[^#]*\brclone\b' <<<"$SERVER_CODE"; then
    pass "rclone installed from apt"
else
    failt "rclone not installed from apt"
fi
if grep -qE 'apt-get install -y[^#]*\bage\b' <<<"$SERVER_CODE"; then
    pass "age installed from apt"
else
    failt "age not installed from apt"
fi

# The deploy installs the nightly cron in /etc/cron.d (with flock). A second,
# un-locked root crontab entry made two backups run at 02:00 at once.
if grep -qE 'printf .*CRON_CMD|echo .*CRON_CMD' <<<"$SERVER_CODE"; then
    failt "server setup still writes its own root crontab entry for the nightly backup"
else
    pass "server setup does not add a second nightly cron"
fi
if grep -qE "grep -v .*server-nightly-backup|grep -v .*BACKUP_SCRIPT" <<<"$SERVER_CODE"; then
    pass "server setup removes an old root crontab entry"
else
    failt "server setup does not remove an old root crontab entry"
fi
if grep -qE 'nexus_uploads_DATE\.tar\.gz /tmp|tar xzf /in/nexus_uploads_DATE\.tar\.gz' <<<"$SERVER_CODE"; then
    failt "printed restore help still names the old unencrypted file"
else
    pass "printed restore help does not name unencrypted files"
fi

# ---------------------------------------------------------------------------
# OneDrive (22 Dec 2026). The server's rclone.conf now holds two sign-ins, so
# neither setup script may replace the whole file.
OD="$REPO_ROOT/scripts/setup-rclone-onedrive.sh"
MERGE="$REPO_ROOT/scripts/install-rclone-remote.sh"
OD_CODE="$( [ -f "$OD" ] && code "$OD" || true)"
if grep -qE 'access_scopes="?Files\.ReadWrite offline_access"?' <<<"$OD_CODE"; then
    pass "OneDrive setup asks only for the signed-in person's own files"
else
    failt "OneDrive setup does not limit access_scopes"
fi
if grep -qE 'Files\.(Read|ReadWrite)\.All|Sites\.' <<<"$OD_CODE"; then
    failt "OneDrive setup asks for other people's files or sites"
else
    pass "no access to other people's files or sites requested"
fi
for pair in "Drive:$LOCAL_CODE" "OneDrive:$OD_CODE"; do
    if grep -q 'install-rclone-remote.sh' <<<"${pair#*:}" && ! grep -qE 'mv .*rclone\.conf /root' <<<"${pair#*:}"; then
        pass "${pair%%:*} setup merges its sign-in into the server's config"
    else
        failt "${pair%%:*} setup overwrites the server's whole rclone.conf"
    fi
done

T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
printf '[gdrive]\ntype = drive\ntoken = G1\n\n[onedrive]\ntype = onedrive\ntoken = OLD\n\n[other]\ntoken = X\n' > "$T/conf"
printf '[onedrive]\ntype = onedrive\ntoken = NEW\n' > "$T/new"
if RCLONE_CONF="$T/conf" bash "$MERGE" onedrive "$T/new" >/dev/null 2>&1; then pass "merge exits 0"; else failt "merge failed"; fi
grep -q 'token = G1' "$T/conf" && grep -q 'token = X' "$T/conf" && pass "other sign-ins kept" || failt "another sign-in was lost"
grep -q 'token = NEW' "$T/conf" && ! grep -q 'token = OLD' "$T/conf" && [ "$(grep -c '^\[onedrive\]' "$T/conf")" = 1 ] \
    && pass "OneDrive sign-in replaced, not duplicated" || failt "OneDrive sign-in not replaced cleanly"
[ ! -e "$T/new" ] && pass "uploaded token file removed" || failt "uploaded token file left behind"
printf '[onedrive]\ntoken = A\n[gdrive]\ntoken = B\n' > "$T/two"; cp "$T/conf" "$T/before"
if RCLONE_CONF="$T/conf" bash "$MERGE" onedrive "$T/two" >/dev/null 2>&1; then failt "merge accepted a file with two sign-ins"; else pass "merge refuses a file with two sign-ins"; fi
cmp -s "$T/conf" "$T/before" && pass "config unchanged after a refusal" || failt "config changed after a refusal"
printf '[onedrive]\ntoken = FIRST\n' > "$T/first"
RCLONE_CONF="$T/sub/dir/conf" bash "$MERGE" onedrive "$T/first" >/dev/null 2>&1 && grep -q FIRST "$T/sub/dir/conf" && pass "merge creates the config when there is none" || failt "merge cannot create the config"

echo
if [ "$FAILURES" -gt 0 ]; then echo "FAILED: $FAILURES check(s)" >&2; exit 1; fi
echo "PASS: Drive setup scripts request the narrow scope and install from apt"
