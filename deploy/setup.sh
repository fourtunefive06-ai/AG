#!/usr/bin/env bash
# Absel Global on our own server (Ubuntu). Run once as root:
#   curl -fsSL https://raw.githubusercontent.com/fourtunefive06-ai/AG/main/deploy/setup.sh | bash
# Safe to run again: it only adds what's missing.
#
# What it sets up
#   - Node.js 22 (official build), the app in /opt/absel/app (from GitHub), running as user "absel" under systemd
#   - the database: a SQLite file in /var/lib/absel (fast, on the server's own disk), backed up every night
#   - Caddy in front: HTTPS certificates by itself (Let's Encrypt), HTTP → HTTPS
#   - firewall (only SSH, HTTP, HTTPS), fail2ban for SSH, automatic security updates
# Settings (API keys etc.) go in /etc/absel/absel.env — never in GitHub.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
REPO="https://github.com/fourtunefive06-ai/AG.git"
APP=/opt/absel/app DATA=/var/lib/absel ENVF=/etc/absel/absel.env BK=/var/backups/absel
[ "$(id -u)" = 0 ] || { echo "Run as root"; exit 1; }
say() { printf '\n\033[1;34m▶ %s\033[0m\n' "$*"; }

say "System packages"
apt-get update -qq
apt-get -y -qq upgrade
apt-get -y -qq install curl ca-certificates git ufw fail2ban unattended-upgrades sqlite3 xz-utils debian-keyring debian-archive-keyring apt-transport-https gnupg
timedatectl set-timezone UTC || true

say "Node.js 22"
if ! command -v node >/dev/null || ! node -e 'process.exit(+process.versions.node.split(".")[0]===22&&+process.versions.node.split(".")[1]>=13?0:1)'; then
  arch=$(uname -m); case "$arch" in x86_64) a=x64;; aarch64) a=arm64;; *) echo "Unsupported CPU $arch"; exit 1;; esac
  base=https://nodejs.org/dist/latest-v22.x
  f=$(curl -fsSL $base/SHASUMS256.txt | awk -v a="$a" '$2 ~ "linux-"a".tar.xz$" {print $2}')
  curl -fsSLO "$base/$f"; curl -fsSL $base/SHASUMS256.txt | grep " $f\$" | sha256sum -c -
  tar -xJf "$f" -C /usr/local --strip-components=1 --exclude CHANGELOG.md --exclude LICENSE --exclude README.md; rm -f "$f"
fi
node -v

say "Caddy (HTTPS)"
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg --yes
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get -y -qq install caddy
fi

say "App user, folders and code"
id absel >/dev/null 2>&1 || useradd --system --home /opt/absel --shell /usr/sbin/nologin absel
mkdir -p /opt/absel "$DATA" "$BK" /etc/absel
if [ -d "$APP/.git" ]; then git -C "$APP" pull -q --ff-only; else git clone -q "$REPO" "$APP"; fi
chown -R absel:absel /opt/absel "$DATA"; chmod 700 "$DATA" "$BK"

git config --system --get-all safe.directory | grep -qx /opt/absel/app || git config --system --add safe.directory /opt/absel/app
say "Settings file"
if [ ! -f "$ENVF" ]; then
  cat > "$ENVF" <<'EOF'
# Absel Global settings on this server. Keep private (only root and the app can read it).
# Below the line, paste the same values as in Render → Environment, EXCEPT DATABASE_URL (not used here).
NODE_ENV=production
PORT=3000
TRUST_PROXY=1
DB_FILE=/var/lib/absel/crm.db
DATABASE_URL=
# STANDBY=1 = test copy: no emails/WhatsApp/Telegram/MT5 jobs run. Remove it on the day we switch the domain.
STANDBY=1
# ---- from Render ----
EOF
fi
chown root:absel "$ENVF"; chmod 640 "$ENVF"

say "Service"
cat > /etc/systemd/system/absel.service <<EOF
[Unit]
Description=Absel Global (website, client area, CRM)
After=network-online.target
Wants=network-online.target

[Service]
User=absel
Group=absel
WorkingDirectory=$APP
EnvironmentFile=$ENVF
ExecStart=/usr/local/bin/node --disable-warning=ExperimentalWarning server.js
Restart=always
RestartSec=3
TimeoutStopSec=20
LimitNOFILE=65536
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA $APP/db

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable absel >/dev/null

say "Caddy site"
IP=$(curl -fsS4 https://api.ipify.org || hostname -I | awk '{print $1}')
TEST_HOST="$(echo "$IP" | tr . -).sslip.io"
if [ ! -f /etc/caddy/Caddyfile.absel ]; then
  cat > /etc/caddy/Caddyfile <<EOF
# Test address until the domain is switched: https://$TEST_HOST
# On switch day add the domains, e.g.:  abselglobal.com, www.abselglobal.com, $TEST_HOST {
$TEST_HOST {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
	header -Server
}
EOF
  touch /etc/caddy/Caddyfile.absel
fi
systemctl enable caddy >/dev/null; systemctl reload caddy || systemctl restart caddy

say "Firewall, fail2ban, security updates"
ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null
ufw --force enable >/dev/null
systemctl enable --now fail2ban >/dev/null
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true

say "Nightly database backup (kept 14 days)"
cat > /usr/local/bin/absel-backup <<'EOF'
#!/usr/bin/env bash
# Consistent copy of the live database (safe while the app runs), compressed, last 14 days kept.
set -euo pipefail
DB=/var/lib/absel/crm.db BK=/var/backups/absel
[ -f "$DB" ] || exit 0
f="$BK/crm-$(date -u +%Y%m%d-%H%M).db"
sqlite3 "$DB" ".backup '$f'" && sqlite3 "$f" "PRAGMA integrity_check;" | grep -qx ok && gzip -f "$f"
find "$BK" -name 'crm-*.db.gz' -mtime +14 -delete
EOF
chmod 750 /usr/local/bin/absel-backup
echo "30 2 * * * root /usr/local/bin/absel-backup" > /etc/cron.d/absel-backup

say "Update command (absel-deploy)"
cat > /usr/local/bin/absel-deploy <<'EOF'
#!/usr/bin/env bash
# Get the newest code from GitHub and restart (about 3 seconds). Backs the database up first.
set -euo pipefail
/usr/local/bin/absel-backup || true
sudo -u absel git -C /opt/absel/app pull --ff-only
systemctl restart absel
sleep 3; systemctl is-active --quiet absel && echo "✔ Running $(git -C /opt/absel/app log -1 --format='%h %s')" || { journalctl -u absel -n 40 --no-pager; exit 1; }
EOF
chmod 750 /usr/local/bin/absel-deploy

say "Done"
echo "Test address:  https://$TEST_HOST"
echo "Next steps:"
echo "  1) Paste the Render settings:      nano $ENVF"
echo "  2) Copy the database from Neon:    sudo -u absel node $APP/tools/pg-to-sqlite.js $DATA/crm.db"
echo "  3) Start:                          systemctl start absel && journalctl -u absel -f"
