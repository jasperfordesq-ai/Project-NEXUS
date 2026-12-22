#!/usr/bin/env bash
# Copyright © 2024–2026 Jasper Ford
# SPDX-License-Identifier: AGPL-3.0-or-later
# Author: Jasper Ford
# See NOTICE file for attribution and acknowledgements.
#
# F-123: the nightly backup must never send a readable file offsite.
#
# Runs scripts/server-nightly-backup.sh against stub docker/rclone/curl and a
# real `age`, then inspects what reached the fake Google Drive folder:
#   - only age-encrypted files, never the plain .gz/.tar.gz;
#   - each file opens with EITHER configured key on its own (key redundancy);
#   - no recipients / one recipient / failed upload ⇒ nothing plain is sent,
#     the run exits non-zero and a Telegram alert is attempted;
#   - with no offsite remote configured the local backup still succeeds.
#
# Needs bash, age, age-keygen, tar, gzip, coreutils, findutils. Run it in a
# throwaway container rather than on the Windows host:
#   MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD/scripts:/repo/scripts:ro" alpine:3.20 \
#     sh -c 'apk add -q bash age coreutils findutils && bash /repo/scripts/test/test-backup-offsite-encryption.sh'

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$REPO_ROOT/scripts/server-nightly-backup.sh"
STUBS="$REPO_ROOT/scripts/test/backup-stubs"

for tool in age age-keygen tar gzip; do
    command -v "$tool" >/dev/null || { echo "SKIP-AS-FAIL: $tool not installed" >&2; exit 1; }
done

WORK="$(mktemp -d -t nexus-backup-enc-XXXXXX)"
trap 'rm -rf "$WORK"' EXIT

FAILURES=0
pass() { echo "  ok   $1"; }
failt() { echo "  FAIL $1" >&2; FAILURES=$((FAILURES + 1)); }

age-keygen -o "$WORK/key-a.txt" 2>/dev/null
age-keygen -o "$WORK/key-b.txt" 2>/dev/null
PUB_A="$(age-keygen -y "$WORK/key-a.txt")"
PUB_B="$(age-keygen -y "$WORK/key-b.txt")"

# Fresh sandbox per case: backup dir, fake .env, fake remote, logs.
setup_case() {
    CASE="$WORK/$1"
    mkdir -p "$CASE/backups" "$CASE/remote" "$CASE/bin"
    printf 'APP_KEY=base64:dGVzdC1hcHAta2V5\nDB_DATABASE=nexus\nDB_USERNAME=nexus\nDB_PASSWORD=secret\n' > "$CASE/.env"
    printf 'TELEGRAM_BOT_TOKEN=123:abc\nTELEGRAM_CHAT_ID=42\n' > "$CASE/alerts.env"
    for s in docker rclone curl; do
        cp "$STUBS/$s" "$CASE/bin/$s"
        chmod +x "$CASE/bin/$s"
    done
    : > "$CASE/curl.log"
    : > "$CASE/rclone.log"
}

run_backup() {
    env PATH="$CASE/bin:$PATH" \
        BACKUP_DIR="$CASE/backups" \
        ENV_FILE="$CASE/.env" \
        BACKUP_DATE="2026-10-02" \
        BACKUP_ALERT_ENV="$CASE/alerts.env" \
        FAKE_REMOTE_ROOT="$CASE/remote" \
        RCLONE_STUB_LOG="$CASE/rclone.log" \
        CURL_STUB_LOG="$CASE/curl.log" \
        DRILL_IDENTITY_FILE="$CASE/no-drill-key" \
        "$@" \
        bash "$SCRIPT" > "$CASE/out.log" 2>&1
}

REMOTE_DIR_NAME="gdrive/nexus-backups"
plain_names=(nexus_db_2026-10-02.sql.gz nexus_uploads_2026-10-02.tar.gz nexus_storage_2026-10-02.tar.gz)

# ---------------------------------------------------------------------------
echo "case 1: two recipients — only encrypted files reach Drive, each key opens them"
setup_case happy
printf '# key A\n%s\n# key B\n%s\n' "$PUB_A" "$PUB_B" > "$CASE/recipients"
# Retention is 30 days: a 29-day-old backup stays, a 35-day-old one goes.
for t in db:sql.gz uploads:tar.gz storage:tar.gz; do
    touch -d '29 days ago' "$CASE/backups/nexus_${t%%:*}_recent.${t#*:}"
    touch -d '35 days ago' "$CASE/backups/nexus_${t%%:*}_expired.${t#*:}"
done
if run_backup BACKUP_AGE_RECIPIENTS_FILE="$CASE/recipients"; then
    pass "backup exits 0"
else
    failt "backup exited non-zero"; cat "$CASE/out.log" >&2
fi
remote="$CASE/remote/$REMOTE_DIR_NAME"
if [ -n "$(find "$remote" -type f ! -name '*.age' 2>/dev/null)" ]; then
    failt "a non-.age file reached the remote: $(find "$remote" -type f ! -name '*.age')"
else
    pass "no plain file on the remote"
fi
for n in "${plain_names[@]}"; do
    enc="$remote/$n.age"
    if [ ! -s "$enc" ]; then failt "$n.age missing from remote"; continue; fi
    [ "$(head -c 21 "$enc")" = "age-encryption.org/v1" ] && pass "$n.age has an age header" || failt "$n.age is not age-encrypted"
    if gzip -t "$enc" 2>/dev/null; then failt "$n.age is readable as gzip"; fi
    for k in a b; do
        if age -d -i "$WORK/key-$k.txt" "$enc" | cmp -s - "$CASE/backups/$n"; then
            pass "key $k alone decrypts $n to the local copy"
        else
            failt "key $k could not decrypt $n to the local copy"
        fi
    done
done
canary="$remote/nexus_keycheck_2026-10-02.txt.age"
if [ -s "$canary" ] && age -d -i "$WORK/key-b.txt" "$canary" | grep -q "Project NEXUS backup key check"; then
    pass "key-check canary uploaded and opens with key B"
else
    failt "key-check canary missing or does not open"
fi
config="$remote/nexus_config_2026-10-02.tar.gz.age"
if [ -s "$config" ] && age -d -i "$WORK/key-a.txt" "$config" | tar -xzOf - .env | grep -q '^APP_KEY=base64:dGVzdC1hcHAta2V5$'; then
    pass "server config (.env with APP_KEY) uploaded encrypted and opens with key A"
else
    failt "server config backup missing, or does not contain the APP_KEY"
fi
[ -z "$(find "$CASE/backups" -maxdepth 1 -name 'nexus_config*')" ] && pass "no plain config copy kept in the backups folder" || failt "plain config copy left in the backups folder"
[ -z "$(find "$CASE/backups" -name '*.partial')" ] && pass "no .partial files left" || failt ".partial files left behind"
for n in "${plain_names[@]}"; do
    [ -s "$CASE/backups/$n" ] && pass "local copy $n kept, plain" || failt "local copy $n missing"
done
[ -d "$CASE/backups/offsite" ] && failt "encrypted staging folder left behind on the server" || pass "encrypted staging folder cleaned up"
grep -q -- "--include nexus_\*.age" "$CASE/rclone.log" && grep -q '^rclone delete .*--min-age' "$CASE/rclone.log" \
    && pass "remote prune is limited to nexus_*.age" || failt "remote prune not limited to nexus_*.age"
grep -q -- '^rclone delete .*--min-age 30d' "$CASE/rclone.log" \
    && pass "offsite copies are kept 30 days" || failt "offsite retention is not 30 days"
for t in db:sql.gz uploads:tar.gz storage:tar.gz; do
    [ -e "$CASE/backups/nexus_${t%%:*}_recent.${t#*:}" ] && pass "29-day-old ${t%%:*} backup kept" || failt "29-day-old ${t%%:*} backup deleted"
    [ -e "$CASE/backups/nexus_${t%%:*}_expired.${t#*:}" ] && failt "35-day-old ${t%%:*} backup not deleted" || pass "35-day-old ${t%%:*} backup deleted"
done
if grep -q '^rclone sync' "$CASE/rclone.log"; then failt "rclone sync still used (would mirror plain files)"; else pass "no rclone sync"; fi
[ ! -s "$CASE/curl.log" ] && pass "no alert on success" || failt "alert sent on success"

# ---------------------------------------------------------------------------
echo "case 11: OneDrive gets the same encrypted files, and nothing else there is touched"
setup_case onedrive
printf '%s\n%s\n' "$PUB_A" "$PUB_B" > "$CASE/recipients"
od="$CASE/remote/onedrive"
mkdir -p "$od/nexus-backups"
# The OneDrive is a person's own: their files sit beside the backups folder.
printf 'personal\n' > "$od/old-letter.docx"
printf 'personal\n' > "$od/nexus-backups/notes.txt"
printf 'x\n' > "$od/nexus-backups/nexus_db_expired.sql.gz.age"
printf 'x\n' > "$od/nexus-backups/nexus_db_recent.sql.gz.age"
touch -d '400 days ago' "$od/old-letter.docx" "$od/nexus-backups/notes.txt"
touch -d '35 days ago' "$od/nexus-backups/nexus_db_expired.sql.gz.age"
touch -d '29 days ago' "$od/nexus-backups/nexus_db_recent.sql.gz.age"
if run_backup BACKUP_AGE_RECIPIENTS_FILE="$CASE/recipients"; then
    pass "backup exits 0"
else
    failt "backup exited non-zero"; tail -5 "$CASE/out.log" >&2
fi
for f in nexus_db_2026-10-02.sql.gz nexus_uploads_2026-10-02.tar.gz nexus_storage_2026-10-02.tar.gz nexus_config_2026-10-02.tar.gz nexus_keycheck_2026-10-02.txt; do
    cmp -s "$od/nexus-backups/$f.age" "$CASE/remote/$REMOTE_DIR_NAME/$f.age" && pass "$f.age is on OneDrive and Drive" || failt "$f.age missing from OneDrive, or different"
done
[ -z "$(find "$od" -name '*.gz')" ] && pass "no plain backup on OneDrive" || failt "plain backup on OneDrive"
[ -e "$od/old-letter.docx" ] && [ -e "$od/nexus-backups/notes.txt" ] && pass "personal files untouched" || failt "a personal file was deleted"
[ -e "$od/nexus-backups/nexus_db_recent.sql.gz.age" ] && pass "29-day-old OneDrive copy kept" || failt "29-day-old OneDrive copy deleted"
[ ! -e "$od/nexus-backups/nexus_db_expired.sql.gz.age" ] && pass "35-day-old OneDrive copy deleted" || failt "35-day-old OneDrive copy kept"
grep -q '^rclone delete onedrive:nexus-backups .*--onedrive-hard-delete' "$CASE/rclone.log" \
    && pass "expired OneDrive copies skip the recycle bin (30 days means 30)" || failt "expired OneDrive copies would sit in the recycle bin"

for spec in "12|onedrive|gdrive|OneDrive|Google Drive" "13|gdrive|onedrive|Google Drive|OneDrive"; do
    IFS='|' read -r num bad good bad_name good_name <<<"$spec"
    echo "case $num: upload to $bad_name fails — $good_name still gets its copy, alert names $bad_name"
    setup_case "case$num"
    printf '%s\n%s\n' "$PUB_A" "$PUB_B" > "$CASE/recipients"
    mkdir -p "$CASE/remote/$bad/nexus-backups"
    touch -d '35 days ago' "$CASE/remote/$bad/nexus-backups/nexus_db_expired.sql.gz.age"
    if run_backup BACKUP_AGE_RECIPIENTS_FILE="$CASE/recipients" STUB_RCLONE_FAIL_COPY="$bad"; then
        failt "case $num: backup exited 0"
    else
        pass "case $num: backup exits non-zero"
    fi
    [ -s "$CASE/remote/$good/nexus-backups/nexus_db_2026-10-02.sql.gz.age" ] && pass "case $num: $good_name has tonight's copy" || failt "case $num: $good_name did not get its copy"
    grep -q "OFFSITE" "$CASE/curl.log" && grep -q "NOT sent to $bad_name" "$CASE/curl.log" && grep -q "safely sent to $good_name" "$CASE/curl.log" \
        && pass "case $num: alert says which copy failed and which worked" || { failt "case $num: alert unclear"; cat "$CASE/curl.log" >&2; }
    [ -e "$CASE/remote/$bad/nexus-backups/nexus_db_expired.sql.gz.age" ] && pass "case $num: old copies kept where tonight's failed" || failt "case $num: old copies pruned although tonight's failed"
    [ ! -d "$CASE/backups/offsite" ] && pass "case $num: staging folder cleaned up" || failt "case $num: staging folder left behind"
done

echo "case 14: OneDrive sign-in missing on the server — Drive copy made, alert"
setup_case onedrive_missing
printf '%s\n%s\n' "$PUB_A" "$PUB_B" > "$CASE/recipients"
if run_backup BACKUP_AGE_RECIPIENTS_FILE="$CASE/recipients" STUB_RCLONE_REMOTES="gdrive:"; then
    failt "backup exited 0 with no OneDrive sign-in"
else
    pass "backup exits non-zero"
fi
[ -s "$CASE/remote/$REMOTE_DIR_NAME/nexus_db_2026-10-02.sql.gz.age" ] && pass "Drive copy made" || failt "Drive copy not made"
grep -q "OneDrive" "$CASE/curl.log" && pass "alert names OneDrive" || failt "alert does not name OneDrive"

echo "case 14b: OneDrive deliberately off (BACKUP_ONEDRIVE_REQUIRED=0) — Drive only, exit 0"
setup_case onedrive_off
printf '%s\n%s\n' "$PUB_A" "$PUB_B" > "$CASE/recipients"
if run_backup BACKUP_AGE_RECIPIENTS_FILE="$CASE/recipients" STUB_RCLONE_REMOTES="gdrive:" BACKUP_ONEDRIVE_REQUIRED=0; then
    pass "backup exits 0"
else
    failt "backup exited non-zero"; tail -5 "$CASE/out.log" >&2
fi

# ---------------------------------------------------------------------------
echo "case 2: recipients file missing — nothing uploaded, loud failure"
setup_case no_recipients
if run_backup BACKUP_AGE_RECIPIENTS_FILE="$CASE/does-not-exist"; then
    failt "backup exited 0 with no recipients configured"
else
    pass "backup exits non-zero"
fi
[ -z "$(find "$CASE/remote" -type f 2>/dev/null)" ] && pass "nothing reached the remote" || failt "files reached the remote without encryption keys"
[ -s "$CASE/backups/nexus_db_2026-10-02.sql.gz" ] && pass "local backup still made" || failt "local backup not made"
grep -q "OFFSITE" "$CASE/curl.log" && pass "Telegram alert attempted" || failt "no Telegram alert attempted"
grep -q "123:abc" "$CASE/curl.log" && ! grep -q "^curl .*123:abc" "$CASE/curl.log" \
    && pass "bot token passed on stdin, not the command line" || failt "bot token visible on curl command line"

# ---------------------------------------------------------------------------
echo "case 3: only one recipient — refused (no spare key)"
setup_case one_recipient
printf '%s\n' "$PUB_A" > "$CASE/recipients"
if run_backup BACKUP_AGE_RECIPIENTS_FILE="$CASE/recipients"; then
    failt "backup exited 0 with a single recipient"
else
    pass "backup exits non-zero"
fi
[ -z "$(find "$CASE/remote" -type f 2>/dev/null)" ] && pass "nothing reached the remote" || failt "files reached the remote with a single key"

# ---------------------------------------------------------------------------
echo "case 4: upload fails — loud failure, alert"
setup_case upload_fails
printf '%s\n%s\n' "$PUB_A" "$PUB_B" > "$CASE/recipients"
if run_backup BACKUP_AGE_RECIPIENTS_FILE="$CASE/recipients" STUB_RCLONE_FAIL_COPY=1; then
    failt "backup exited 0 although the upload failed"
else
    pass "backup exits non-zero"
fi
grep -q "OFFSITE" "$CASE/curl.log" && pass "Telegram alert attempted" || failt "no Telegram alert attempted"
[ -d "$CASE/backups/offsite" ] && failt "encrypted staging folder left behind after failure" || pass "encrypted staging folder cleaned up after failure"

# ---------------------------------------------------------------------------
echo "case 5: offsite deliberately disabled (BACKUP_OFFSITE_REQUIRED=0) — local backup only, exit 0"
setup_case no_remote
if run_backup STUB_RCLONE_REMOTES="" BACKUP_OFFSITE_REQUIRED=0 BACKUP_AGE_RECIPIENTS_FILE="$CASE/does-not-exist"; then
    pass "backup exits 0"
else
    failt "backup exited non-zero with offsite disabled"; cat "$CASE/out.log" >&2
fi
[ -z "$(find "$CASE/remote" -type f 2>/dev/null)" ] && pass "nothing uploaded" || failt "uploaded with no remote"

echo "case 5b: Drive sign-in missing on the server (default) — failure + alert, not a quiet skip"
setup_case remote_missing
printf '%s\n%s\n' "$PUB_A" "$PUB_B" > "$CASE/recipients"
if run_backup STUB_RCLONE_REMOTES="" BACKUP_AGE_RECIPIENTS_FILE="$CASE/recipients"; then
    failt "backup exited 0 with no offsite remote"
else
    pass "backup exits non-zero"
fi
grep -q "OFFSITE" "$CASE/curl.log" && pass "Telegram alert attempted" || failt "no alert for the missing remote"

echo "case 6: database dump cut short — nothing uploaded, alert"
setup_case incomplete_dump
printf '%s\n%s\n' "$PUB_A" "$PUB_B" > "$CASE/recipients"
if run_backup BACKUP_AGE_RECIPIENTS_FILE="$CASE/recipients" STUB_DUMP_INCOMPLETE=1; then
    failt "backup exited 0 with an incomplete dump"
else
    pass "backup exits non-zero"
fi
[ -z "$(find "$CASE/remote" -type f 2>/dev/null)" ] && pass "incomplete dump not uploaded" || failt "incomplete dump uploaded"
grep -q "NIGHTLY BACKUP FAILED" "$CASE/curl.log" && pass "Telegram alert attempted" || failt "no alert for the failed dump"

echo "case 7: one owner key + the drill key — refused (the drill key dies with the server)"
setup_case owner_plus_drill
age-keygen -o "$CASE/drill-key" 2>/dev/null
printf '%s\n%s\n' "$PUB_A" "$(age-keygen -y "$CASE/drill-key")" > "$CASE/recipients"
if run_backup BACKUP_AGE_RECIPIENTS_FILE="$CASE/recipients" DRILL_IDENTITY_FILE="$CASE/drill-key"; then
    failt "backup exited 0 with only one owner key"
else
    pass "backup exits non-zero"
fi
[ -z "$(find "$CASE/remote" -type f 2>/dev/null)" ] && pass "nothing uploaded" || failt "uploaded with only one owner key"
grep -qi "owner" "$CASE/out.log" && pass "says an owner key is missing" || failt "message does not mention owner keys"

echo "case 7b: two owner keys + the drill key — accepted"
setup_case two_owner_plus_drill
age-keygen -o "$CASE/drill-key" 2>/dev/null
printf '%s\n%s\n%s\n' "$PUB_A" "$PUB_B" "$(age-keygen -y "$CASE/drill-key")" > "$CASE/recipients"
if run_backup BACKUP_AGE_RECIPIENTS_FILE="$CASE/recipients" DRILL_IDENTITY_FILE="$CASE/drill-key"; then
    pass "backup exits 0"
else
    failt "backup failed with two owner keys + drill key"; tail -5 "$CASE/out.log" >&2
fi
age -d -i "$CASE/drill-key" "$CASE/remote/$REMOTE_DIR_NAME/nexus_db_2026-10-02.sql.gz.age" | cmp -s - "$CASE/backups/nexus_db_2026-10-02.sql.gz" \
    && pass "drill key opens the uploaded database backup" || failt "drill key cannot open the upload"

for spec in "8|dump command dies part-way|STUB_DUMP_FAIL=1" \
            "9|uploads volume does not exist|STUB_VOLUME_MISSING=nexus-php-uploads" \
            "10|volumes are empty|STUB_EMPTY_VOLUME=1"; do
    IFS='|' read -r num what var <<<"$spec"
    echo "case $num: $what — nothing uploaded, alert, no healthy-looking file left"
    setup_case "case$num"
    printf '%s\n%s\n' "$PUB_A" "$PUB_B" > "$CASE/recipients"
    if run_backup BACKUP_AGE_RECIPIENTS_FILE="$CASE/recipients" "$var"; then
        failt "case $num: backup exited 0"
    else
        pass "case $num: backup exits non-zero"
    fi
    [ -z "$(find "$CASE/remote" -type f 2>/dev/null)" ] && pass "case $num: nothing uploaded" || failt "case $num: something uploaded"
    grep -q "NIGHTLY BACKUP FAILED" "$CASE/curl.log" && pass "case $num: Telegram alert attempted" || failt "case $num: no alert"
    [ -z "$(find "$CASE/backups" -name '*.partial')" ] && pass "case $num: no .partial left" || failt "case $num: .partial left"
done
[ ! -e "$WORK/case8/backups/nexus_db_2026-10-02.sql.gz" ] && pass "case 8: no broken database file under the real name" || failt "case 8: broken database file left under the real name"

echo
if [ "$FAILURES" -gt 0 ]; then
    echo "FAILED: $FAILURES check(s)" >&2
    exit 1
fi
echo "PASS: nightly offsite backups are encrypted"
