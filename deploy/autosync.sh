#!/usr/bin/env bash
# Keep this server on the same code as GitHub: every 2 minutes, if there's a new commit on its branch, pull it and restart.
# The branch is in /etc/absel/branch (default main). The Hostinger server follows "hostinger" (main + features only for it).
# Install once as root:  bash /opt/absel/app/deploy/autosync.sh
set -euo pipefail
git config --system --get-all safe.directory | grep -qx /opt/absel/app || git config --system --add safe.directory /opt/absel/app
cat > /usr/local/bin/absel-sync <<'EOF'
#!/usr/bin/env bash
# New commit on GitHub main → pull and restart (only if the app is running). Quiet when nothing changed.
set -euo pipefail
cd /opt/absel/app
B=$(cat /etc/absel/branch 2>/dev/null || echo main)
sudo -u absel git fetch -q origin "$B"
[ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$B")" ] && exit 0
if [ "$(git rev-parse --abbrev-ref HEAD)" != "$B" ]; then sudo -u absel git checkout -q -B "$B" "origin/$B"; else sudo -u absel git merge -q --ff-only "origin/$B"; fi
echo "updated to $(git log -1 --format='%h %s')"
if systemctl is-active --quiet absel; then /usr/local/bin/absel-backup || true; systemctl restart absel; fi
EOF
chmod 750 /usr/local/bin/absel-sync
cat > /etc/systemd/system/absel-sync.service <<'EOF'
[Unit]
Description=Absel: follow the GitHub branch in /etc/absel/branch
[Service]
Type=oneshot
ExecStart=/usr/local/bin/absel-sync
EOF
cat > /etc/systemd/system/absel-sync.timer <<'EOF'
[Unit]
Description=Absel: check GitHub for new code every 2 minutes
[Timer]
OnBootSec=1min
OnUnitActiveSec=2min
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now absel-sync.timer >/dev/null
/usr/local/bin/absel-sync || true
echo "✔ Auto-update on: this server follows GitHub main (checks every 2 minutes). Log: journalctl -u absel-sync"
