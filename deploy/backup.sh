#!/usr/bin/env bash
# Absel database backup. Installed as /usr/local/bin/absel-backup, run every 15 minutes by cron.
# - Consistent copy of the live SQLite DB (safe while the app runs), integrity-checked, gzip, mode 600.
# - recent/: every run, kept 24 hours.   daily/: first copy of each UTC day, kept 35 days.
# - If /usr/local/bin/absel-backup-remote exists it is called with the new file (off-site copy).
# - Writes the time of the last good backup to $BK/last-ok; failures go to syslog (tag absel-backup).
set -euo pipefail
DB=${DB:-/var/lib/absel/crm.db} BK=${BK:-/var/backups/absel}
[ -f "$DB" ] || exit 0
exec 9>/run/absel-backup.lock; flock -n 9 || exit 0
umask 077; mkdir -p "$BK/recent" "$BK/daily"; chmod 700 "$BK"
fail() { logger -t absel-backup "FAILED: $*"; echo "absel-backup FAILED: $*" >&2; exit 1; }
ts=$(date -u +%Y%m%d-%H%M); f="$BK/recent/crm-$ts.db"
sqlite3 "$DB" ".timeout 20000" ".backup '$f'" || fail "sqlite backup"
[ "$(sqlite3 "$f" 'PRAGMA integrity_check;')" = ok ] || { rm -f "$f"; fail "integrity check"; }
gzip -f "$f" || fail "gzip"; f="$f.gz"
d="$BK/daily/crm-$(date -u +%Y%m%d).db.gz"; [ -f "$d" ] || cp "$f" "$d"
find "$BK/recent" -name 'crm-*.db.gz' -mmin +1440 -delete
find "$BK/daily" -name 'crm-*.db.gz' -mtime +35 -delete
date -u +%FT%TZ > "$BK/last-ok"
if [ -x /usr/local/bin/absel-backup-remote ]; then /usr/local/bin/absel-backup-remote "$f" || logger -t absel-backup "off-site copy failed"; fi
