#!/usr/bin/env bash
# One paste does both: the Render settings go into /etc/absel/absel.env, and the latest data is copied from Neon.
# Run as root:  bash /opt/absel/app/deploy/import-env.sh
# Then paste the whole Render .env (Render → AG → Environment → Export) and press Ctrl+D. Nothing you paste is shown or logged.
# Or upload the file first and give its path:  bash import-env.sh /root/render.env   (the file is deleted after reading)
set -euo pipefail
ENVF=/etc/absel/absel.env MARK="# ---- from Render ----"
[ -f "$ENVF" ] || { echo "✖ $ENVF missing: run deploy/setup.sh first"; exit 1; }
SRC="${1:-}"
if [ -n "$SRC" ]; then
  # from an uploaded file (e.g. scp render.env root@server:/root/render.env); the file is deleted afterwards
  [ -f "$SRC" ] || { echo "✖ $SRC not found"; exit 1; }
  RAW=$(cat "$SRC"); shred -u "$SRC" 2>/dev/null || rm -f "$SRC"
else
  echo "Paste the Render .env now (it stays hidden), then press Enter and Ctrl+D:"
  stty -echo 2>/dev/null || true
  RAW=$(cat); stty echo 2>/dev/null || true; echo
fi
[ -n "$RAW" ] || { echo "✖ Nothing pasted"; exit 1; }
TMP=$(mktemp); chmod 600 "$TMP"; DBURL=""; KEYS=()
while IFS= read -r line; do
  line="${line%$'\r'}"; [[ "$line" =~ ^[[:space:]]*# ]] && continue; [[ "$line" == *=* ]] || continue
  k="${line%%=*}"; v="${line#*=}"; k="$(echo "$k" | sed 's/^export //; s/[[:space:]]//g')"
  [[ "$k" =~ ^[A-Z_][A-Z0-9_]*$ ]] || continue
  if [[ "$v" =~ ^\"(.*)\"$ ]] || [[ "$v" =~ ^\'(.*)\'$ ]]; then v="${BASH_REMATCH[1]}"; fi
  case "$k" in
    DATABASE_URL) DBURL="$v"; continue;;                       # used once below for the copy, never saved
    PORT|NODE_ENV|DB_FILE|STANDBY|NODE_OPTIONS|AIKYC|AIKYC_DIR) continue;;  # this server sets these itself
  esac
  printf '%s=%s\n' "$k" "$v" >> "$TMP"; KEYS+=("$k")
done <<< "$RAW"
unset RAW
# keep our own lines above the marker, replace everything below it
awk -v m="$MARK" '{print} $0==m{exit}' "$ENVF" > "$ENVF.new"; grep -qxF "$MARK" "$ENVF.new" || echo "$MARK" >> "$ENVF.new"
cat "$TMP" >> "$ENVF.new"; rm -f "$TMP"
mv "$ENVF.new" "$ENVF"; chown root:absel "$ENVF"; chmod 640 "$ENVF"
echo "✔ Saved ${#KEYS[@]} settings: ${KEYS[*]}"
grep -q '^SESSION_SECRET=.' "$ENVF" || echo "⚠ SESSION_SECRET wasn't in the paste: saved Telegram/AI keys and sign-ins won't carry over"
if [ -n "$DBURL" ]; then
  echo "Copying the latest data from Neon (read-only there)…"
  was=0; systemctl is-active --quiet absel && was=1; [ $was = 1 ] && systemctl stop absel
  DB=/var/lib/absel/crm.db; extra=""; [ -f "$DB" ] && extra="--replace"
  export SOURCE_DATABASE_URL="$DBURL"; sudo -u absel --preserve-env=SOURCE_DATABASE_URL node /opt/absel/app/tools/pg-to-sqlite.js "$DB" $extra; unset SOURCE_DATABASE_URL
  unset DBURL
  [ $was = 1 ] && systemctl start absel
else
  echo "⚠ No DATABASE_URL in the paste: data not copied (run deploy/refresh-db.sh)"
fi
echo "✔ Done. Next: bash /opt/absel/app/deploy/go-live.sh abselglobal.com"
