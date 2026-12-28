#!/usr/bin/env bash
# Fresh copy of the live Neon database onto this server (Neon is only read, never changed).
# Run as root:  bash /opt/absel/app/deploy/refresh-db.sh      (asks for the Neon DATABASE_URL, typing hidden)
# The previous copy is kept as crm.db.before-copy.
set -euo pipefail
DB=/var/lib/absel/crm.db
was=0; systemctl is-active --quiet absel && was=1
[ $was = 1 ] && systemctl stop absel
if [ -f "$DB" ]; then sudo -u absel node /opt/absel/app/tools/pg-to-sqlite.js "$DB" --replace; else sudo -u absel node /opt/absel/app/tools/pg-to-sqlite.js "$DB"; fi
systemctl start absel
sleep 3; systemctl is-active --quiet absel && echo "✔ Copy loaded and the app is running (test mode while STANDBY=1)." || journalctl -u absel -n 30 --no-pager
