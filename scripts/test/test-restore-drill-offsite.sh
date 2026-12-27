#!/usr/bin/env bash
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# F-123: the monthly restore drill must prove the ENCRYPTED OFFSITE copy can be
# restored, and must shout when it cannot.
#
# Runs scripts/restore-drill.sh against stub docker/rclone/curl and a real
# `age`. A wrong or missing key, an unencrypted or stale offsite file, an empty
# restore, or missing alert credentials must each fail the drill (exit 1) and,
# where credentials exist, send a Telegram alert. A good drill restores exactly
# the decrypted dump, sends a "passed" message and leaves no decrypted file.
#
# Run it in a throwaway container:
#   MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD/scripts:/repo/scripts:ro" alpine:3.20 \
#     sh -c 'apk add -q bash age coreutils findutils && bash /repo/scripts/test/test-restore-drill-offsite.sh'

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$REPO_ROOT/scripts/restore-drill.sh"
STUBS="$REPO_ROOT/scripts/test/backup-stubs"

for tool in age age-keygen gzip; do
    command -v "$tool" >/dev/null || { echo "SKIP-AS-FAIL: $tool not installed" >&2; exit 1; }
done

WORK="$(mktemp -d -t nexus-drill-test-XXXXXX)"
trap 'rm -rf "$WORK"' EXIT

FAILURES=0
pass() { echo "  ok   $1"; }
failt() { echo "  FAIL $1" >&2; FAILURES=$((FAILURES + 1)); }

age-keygen -o "$WORK/owner.txt" 2>/dev/null
age-keygen -o "$WORK/drill.txt" 2>/dev/null
age-keygen -o "$WORK/stranger.txt" 2>/dev/null
printf '%s\n%s\n' "$(age-keygen -y "$WORK/owner.txt")" "$(age-keygen -y "$WORK/drill.txt")" > "$WORK/recipients"

TODAY="$(date +%Y-%m-%d)"
OLD="$(date -d "@$(( $(date +%s) - 10 * 86400 ))" +%Y-%m-%d)"

printf -- '-- fake dump\nINSERT INTO users VALUES (1);\n-- Dump completed on %s\n' "$TODAY" | gzip > "$WORK/dump.sql.gz"

setup_case() {
    CASE="$WORK/$1"
    mkdir -p "$CASE/backups" "$CASE/remote/gdrive/nexus-backups" "$CASE/remote/onedrive/nexus-backups" "$CASE/bin" "$CASE/tmp"
    REMOTE="$CASE/remote/gdrive/nexus-backups"
    ONEDRIVE="$CASE/remote/onedrive/nexus-backups"
    printf 'DB_DATABASE=nexus\nDB_USERNAME=nexus\nDB_PASSWORD=secret\n' > "$CASE/.env"
    printf 'TELEGRAM_BOT_TOKEN=123:abc\nTELEGRAM_CHAT_ID=42\n' > "$CASE/alerts.env"
    for s in docker rclone curl; do
        cp "$STUBS/$s" "$CASE/bin/$s"
        chmod +x "$CASE/bin/$s"
    done
    : > "$CASE/curl.log"
    : > "$CASE/docker.log"
    : > "$CASE/restored.sql"
}

# Volume tarballs, as the nightly backup makes them.
mkdir -p "$WORK/vol/sub"
printf 'photo\n' > "$WORK/vol/a.jpg"; printf 'doc\n' > "$WORK/vol/sub/b.pdf"
tar czf "$WORK/vol.tar.gz" -C "$WORK/vol" .

# The server-config archive (.env with APP_KEY), as the nightly backup makes it.
mkdir -p "$WORK/cfg" "$WORK/emptyvol/onlydir"
printf 'APP_KEY=base64:dGVzdA==\nDB_PASS=x\n' > "$WORK/cfg/.env"
tar czf "$WORK/config.tar.gz" -C "$WORK/cfg" .env
tar czf "$WORK/emptyvol.tar.gz" -C "$WORK/emptyvol" .

# put_encrypted DATE — the encrypted files one nightly run uploads.
put_encrypted() {
    age -R "$WORK/recipients" -o "$REMOTE/nexus_db_$1.sql.gz.age" "$WORK/dump.sql.gz"
    age -R "$WORK/recipients" -o "$REMOTE/nexus_uploads_$1.tar.gz.age" "$WORK/vol.tar.gz"
    age -R "$WORK/recipients" -o "$REMOTE/nexus_storage_$1.tar.gz.age" "$WORK/vol.tar.gz"
    age -R "$WORK/recipients" -o "$REMOTE/nexus_config_$1.tar.gz.age" "$WORK/config.tar.gz"
    cp "$REMOTE"/nexus_*_"$1".*.age "$ONEDRIVE/"
}

run_drill() {
    env PATH="$CASE/bin:$PATH" \
        BACKUP_DIR="$CASE/backups" \
        ENV_FILE="$CASE/.env" \
        DRILL_TMP_PARENT="$CASE/tmp" \
        BACKUP_ALERT_ENV="$CASE/alerts.env" \
        DRILL_IDENTITY_FILE="$WORK/drill.txt" \
        BACKUP_AGE_RECIPIENTS_FILE="$WORK/recipients" \
        FAKE_REMOTE_ROOT="$CASE/remote" \
        CURL_STUB_LOG="$CASE/curl.log" \
        DOCKER_STUB_RESTORE_FILE="$CASE/restored.sql" \
        DOCKER_STUB_LOG="$CASE/docker.log" \
        "$@" \
        bash "$SCRIPT" > "$CASE/out.log" 2>&1
}

# F-760: the throwaway database keeps its data in an unnamed volume. `docker rm`
# without -v removes the container and leaves that volume: a complete,
# unencrypted copy of the member database, for good.
expect_volume_removed() {  # $1 label
    local removals
    removals="$(grep -E '^docker rm .*nexus-restore-drill' "$CASE/docker.log" || true)"
    if [ -n "$removals" ] && ! grep -qvE '^docker rm (.* )?(-v|--volumes)( |$)' <<<"$removals"; then
        pass "$1: every removal of the throwaway database also removes its data"
    else
        failt "$1: the throwaway database's data is left on the server"; printf '%s\n' "$removals" >&2
    fi
}

expect_fail() {  # $1 label, $2 text expected in the alert
    if [ "$DRILL_RC" -eq 0 ]; then failt "$1: drill exited 0"; tail -5 "$CASE/out.log" >&2; else pass "$1: drill exits non-zero"; fi
    if grep -q "RESTORE DRILL FAILED" "$CASE/curl.log" && grep -qi -- "$2" "$CASE/curl.log"; then
        pass "$1: Telegram failure alert mentions '$2'"
    else
        failt "$1: no Telegram failure alert mentioning '$2'"; cat "$CASE/curl.log" >&2
    fi
    [ -z "$(ls -A "$CASE/tmp")" ] && pass "$1: no downloaded/decrypted file left behind" || failt "$1: files left in drill temp dir"
}

# ---------------------------------------------------------------------------
echo "case 1: newest offsite copy is encrypted and opens with the drill key"
setup_case happy
put_encrypted "$OLD"
put_encrypted "$TODAY"
printf 'plain old file\n' | gzip > "$REMOTE/nexus_db_2026-04-01.sql.gz"
printf 'plain pre-migrate\n' | gzip > "$REMOTE/pre-migrate-20260401-120000.sql.gz"
printf 'old gpg copy\n' > "$REMOTE/pre-migrate-20260504-130018-bluegreen.sql.gz.gpg"
# A sub-folder the owner might make for old files: must not be mistaken for a backup.
mkdir -p "$REMOTE/zz-old-unencrypted"
DRILL_RC=0; run_drill || DRILL_RC=$?
[ "$DRILL_RC" -eq 0 ] && pass "drill exits 0" || { failt "drill exited $DRILL_RC"; tail -20 "$CASE/out.log" >&2; }
gunzip -c "$WORK/dump.sql.gz" | cmp -s - "$CASE/restored.sql" && pass "restored exactly the decrypted dump" || failt "restored content differs from the dump"
grep -q "RESTORE DRILL PASSED" "$CASE/curl.log" && pass "Telegram 'passed' message sent" || failt "no Telegram 'passed' message"
grep -q "nexus_db_${TODAY}.sql.gz.age" "$CASE/out.log" && pass "drilled the newest file" || failt "did not drill the newest file"
grep -q "2 unencrypted file(s)" "$CASE/curl.log" && pass "reports both unencrypted files on Drive (nightly + pre-migrate), not the .gpg one" || failt "unencrypted-file count wrong: $(grep -o '[0-9?]* unencrypted' "$CASE/curl.log")"
[ -z "$(ls -A "$CASE/tmp")" ] && pass "no decrypted file left behind" || failt "decrypted file left behind"
expect_volume_removed "passed drill"
grep -q "config: nexus_config_${TODAY}.tar.gz.age" "$CASE/curl.log" && pass "server config backup checked (APP_KEY present)" || failt "server config backup not reported as checked"
grep -q "uploads: nexus_uploads_${TODAY}.tar.gz.age" "$CASE/curl.log" && grep -q "storage: nexus_storage_${TODAY}.tar.gz.age" "$CASE/curl.log" && pass "uploads and storage backups were unlocked and checked" || failt "uploads/storage not reported as checked"
grep -q "$(head -c 16 <<<"$(grep -m1 '^age1' "$WORK/recipients")")" "$CASE/curl.log" && pass "PASSED message lists the keys the server encrypts to" || failt "PASSED message does not list the keys"

# ---------------------------------------------------------------------------
echo "case 1b: both places are drilled, each with its own message"
[ "$(grep -c "RESTORE DRILL PASSED" "$CASE/curl.log")" -eq 2 ] && pass "two PASSED messages" || failt "not two PASSED messages"
grep -q "PASSED.*Google Drive" "$CASE/curl.log" && grep -q "PASSED.*OneDrive" "$CASE/curl.log" && pass "one names Google Drive, one names OneDrive" || failt "messages do not name both places"

echo "case 1c: OneDrive copy broken, Drive copy good — drill fails and says which"
setup_case onedrive_broken
put_encrypted "$TODAY"
rm "$ONEDRIVE/nexus_uploads_${TODAY}.tar.gz.age"
DRILL_RC=0; run_drill || DRILL_RC=$?
expect_fail "OneDrive broken" "uploads"
expect_volume_removed "failed drill"
grep -q "FAILED.*OneDrive" "$CASE/curl.log" && grep -q "PASSED.*Google Drive" "$CASE/curl.log" && pass "OneDrive reported failed, Google Drive passed" || failt "messages do not say which place failed"

echo "case 1d: Drive copy broken — the OneDrive copy is still drilled"
setup_case drive_broken
put_encrypted "$TODAY"
rm "$REMOTE/nexus_db_${TODAY}.sql.gz.age"
DRILL_RC=0; run_drill || DRILL_RC=$?
expect_fail "Drive broken" "no encrypted"
grep -q "FAILED.*Google Drive" "$CASE/curl.log" && grep -q "PASSED.*OneDrive" "$CASE/curl.log" && pass "Google Drive reported failed, OneDrive passed" || failt "messages do not say which place failed"

echo "case 1e: OneDrive sign-in missing — fails, unless deliberately off"
setup_case no_onedrive
put_encrypted "$TODAY"
DRILL_RC=0; run_drill STUB_RCLONE_REMOTES="gdrive:" || DRILL_RC=$?
expect_fail "OneDrive sign-in missing" "OneDrive"
DRILL_RC=0; run_drill STUB_RCLONE_REMOTES="gdrive:" BACKUP_ONEDRIVE_REQUIRED=0 || DRILL_RC=$?
[ "$DRILL_RC" -eq 0 ] && pass "drill exits 0 with OneDrive deliberately off" || failt "drill failed with OneDrive deliberately off"

echo "case 2: the drill key cannot open the file (wrong or lost key)"
setup_case wrong_key
put_encrypted "$TODAY"
DRILL_RC=0; run_drill DRILL_IDENTITY_FILE="$WORK/stranger.txt" || DRILL_RC=$?
expect_fail "wrong key" "decrypt"

echo "case 3: drill key file missing"
setup_case no_key
put_encrypted "$TODAY"
DRILL_RC=0; run_drill DRILL_IDENTITY_FILE="$WORK/nope.txt" || DRILL_RC=$?
expect_fail "missing key" "key"

echo "case 4: only unencrypted backups on Drive"
setup_case only_plain
cp "$WORK/dump.sql.gz" "$REMOTE/nexus_db_${TODAY}.sql.gz"
DRILL_RC=0; run_drill || DRILL_RC=$?
expect_fail "only plain" "no encrypted"

echo "case 5: a file named .age that is really plain gzip"
setup_case fake_age
cp "$WORK/dump.sql.gz" "$REMOTE/nexus_db_${TODAY}.sql.gz.age"
DRILL_RC=0; run_drill || DRILL_RC=$?
expect_fail "fake .age" "not encrypted"

echo "case 6: newest offsite copy is 10 days old"
setup_case stale
put_encrypted "$OLD"
DRILL_RC=0; run_drill || DRILL_RC=$?
expect_fail "stale" "days old"

echo "case 6b: uploads backup missing on Drive"
setup_case no_uploads
put_encrypted "$TODAY"
rm "$REMOTE/nexus_uploads_${TODAY}.tar.gz.age"
DRILL_RC=0; run_drill || DRILL_RC=$?
expect_fail "no uploads" "uploads"

echo "case 6c: storage backup decrypts but is not a valid archive"
setup_case bad_storage
put_encrypted "$TODAY"
printf 'not a tarball\n' | age -R "$WORK/recipients" -o "$REMOTE/nexus_storage_${TODAY}.tar.gz.age"
DRILL_RC=0; run_drill || DRILL_RC=$?
expect_fail "bad storage" "storage"

echo "case 6d: uploads backup is from an older night than the database"
setup_case old_uploads
put_encrypted "$TODAY"
rm "$REMOTE/nexus_uploads_${TODAY}.tar.gz.age"
age -R "$WORK/recipients" -o "$REMOTE/nexus_uploads_${OLD}.tar.gz.age" "$WORK/vol.tar.gz"
DRILL_RC=0; run_drill || DRILL_RC=$?
expect_fail "old uploads" "uploads"

echo "case 6e: server config backup missing"
setup_case no_config
put_encrypted "$TODAY"
rm "$REMOTE/nexus_config_${TODAY}.tar.gz.age"
DRILL_RC=0; run_drill || DRILL_RC=$?
expect_fail "no config" "config"

echo "case 6f: config backup present but holds no APP_KEY"
setup_case config_no_key
put_encrypted "$TODAY"
printf 'DB_PASS=x\n' > "$WORK/cfg/.env.nokey"
tar czf "$WORK/config-nokey.tar.gz" -C "$WORK/cfg" --transform 's/.env.nokey/.env/' .env.nokey 2>/dev/null \
    || { mkdir -p "$WORK/cfg2"; printf 'DB_PASS=x\n' > "$WORK/cfg2/.env"; tar czf "$WORK/config-nokey.tar.gz" -C "$WORK/cfg2" .env; }
age -R "$WORK/recipients" -o "$REMOTE/nexus_config_${TODAY}.tar.gz.age" "$WORK/config-nokey.tar.gz"
DRILL_RC=0; run_drill || DRILL_RC=$?
expect_fail "config without APP_KEY" "APP_KEY"

echo "case 6g: uploads archive holds only folders, no files"
setup_case empty_uploads
put_encrypted "$TODAY"
age -R "$WORK/recipients" -o "$REMOTE/nexus_uploads_${TODAY}.tar.gz.age" "$WORK/emptyvol.tar.gz"
DRILL_RC=0; run_drill || DRILL_RC=$?
expect_fail "empty uploads" "no files"

echo "case 7c: live database counts unreadable"
setup_case live_unreadable
put_encrypted "$TODAY"
DRILL_RC=0; run_drill STUB_LIVE_COUNT=0 || DRILL_RC=$?
expect_fail "live unreadable" "live"

echo "case 7: restore produced no rows"
setup_case empty_restore
put_encrypted "$TODAY"
DRILL_RC=0; run_drill STUB_ROW_COUNT=0 || DRILL_RC=$?
expect_fail "empty restore" "missing"

echo "case 7b: tables restored but the triggers did not come back"
setup_case no_triggers
put_encrypted "$TODAY"
DRILL_RC=0; run_drill STUB_DRILL_TRIGGERS=0 || DRILL_RC=$?
expect_fail "no triggers" "triggers"

echo "case 8: no offsite remote configured"
setup_case no_remote
DRILL_RC=0; run_drill STUB_RCLONE_REMOTES="" || DRILL_RC=$?
expect_fail "no remote" "remote"

# ---------------------------------------------------------------------------
echo "case 9: good drill but no alert credentials — must still fail, loudly"
setup_case no_alerts
put_encrypted "$TODAY"
DRILL_RC=0; run_drill BACKUP_ALERT_ENV="$CASE/none.env" || DRILL_RC=$?
[ "$DRILL_RC" -ne 0 ] && pass "drill exits non-zero when it cannot report" || failt "drill exited 0 with no way to report"
grep -q "CANNOT SEND ALERT" "$CASE/out.log" && pass "says it cannot send alerts" || failt "silent about missing alert credentials"

echo "case 9b: good drill but Telegram REJECTS the message (e.g. revoked bot token)"
setup_case alert_rejected
put_encrypted "$TODAY"
DRILL_RC=0; run_drill STUB_CURL_HTTP_STATUS=401 || DRILL_RC=$?
[ "$DRILL_RC" -ne 0 ] && pass "drill exits non-zero when Telegram rejects its message" || failt "drill exited 0 although the alert was rejected"
grep -q "Telegram send failed" "$CASE/out.log" && pass "says the Telegram send failed" || failt "silent about the rejected alert"

echo "case 10: DRILL_SOURCE=local still drills the plain local dump (dev use)"
setup_case local_mode
cp "$WORK/dump.sql.gz" "$CASE/backups/nexus_db_${TODAY}.sql.gz"
DRILL_RC=0; run_drill DRILL_SOURCE=local BACKUP_ALERT_ENV="$CASE/none.env" || DRILL_RC=$?
[ "$DRILL_RC" -eq 0 ] && pass "local drill exits 0" || { failt "local drill exited $DRILL_RC"; tail -20 "$CASE/out.log" >&2; }

echo
if [ "$FAILURES" -gt 0 ]; then
    echo "FAILED: $FAILURES check(s)" >&2
    exit 1
fi
echo "PASS: restore drill proves the encrypted offsite copy"
