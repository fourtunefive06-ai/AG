#!/usr/bin/env bash
# AI onboarding check on this server (Hostinger build). Run as root:  bash /opt/absel/app/deploy/aikyc-install.sh
# Installs the local face-match service, downloads the free lists now and every day at 03:10 UTC, and turns the worker on (AIKYC=1).
set -euo pipefail
APP=/opt/absel/app ENVF=/etc/absel/absel.env
bash "$APP/deploy/face/install.sh"
mkdir -p /var/lib/absel/lists && chown -R absel:absel /var/lib/absel/lists
cat > /etc/cron.d/absel-aikyc-lists <<'EOF'
10 3 * * * absel AIKYC_DIR=/var/lib/absel/lists /usr/local/bin/node /opt/absel/app/tools/aikyc-lists-update.js >> /var/log/absel-lists.log 2>&1
EOF
touch /var/log/absel-lists.log && chown absel:absel /var/log/absel-lists.log
sudo -u absel AIKYC_DIR=/var/lib/absel/lists /usr/local/bin/node "$APP/tools/aikyc-lists-update.js" || echo "(some lists failed: they retry every night)"
grep -q '^AIKYC=' "$ENVF" || { grep -q '^# ---- from Render ----' "$ENVF" && sed -i '/^# ---- from Render ----/i AIKYC=1' "$ENVF" || echo 'AIKYC=1' >> "$ENVF"; }  # above the Render block so a settings import can't remove it
grep -q '^AIKYC_DIR=' "$ENVF" || { grep -q '^# ---- from Render ----' "$ENVF" && sed -i '/^# ---- from Render ----/i AIKYC_DIR=/var/lib/absel/lists' "$ENVF" || echo 'AIKYC_DIR=/var/lib/absel/lists' >> "$ENVF"; }
systemctl is-active --quiet absel && systemctl restart absel || true
echo "✔ AI onboarding check installed. Settings › AI onboarding shows what's connected."
