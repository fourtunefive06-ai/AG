#!/usr/bin/env bash
# Make this server the live one for abselglobal.com. Run as root AFTER:
#   1) /etc/absel/absel.env has the settings from Render (Render → Environment → Export), and
#   2) the database was copied (bash /opt/absel/app/deploy/refresh-db.sh).
# Usage:  bash /opt/absel/app/deploy/go-live.sh abselglobal.com
# It turns off test mode (STANDBY), gives Node enough memory, adds the domain (+www) to HTTPS, restarts and checks.
# Render must be stopped (or its domain removed) so the two servers don't both send messages and run jobs.
set -euo pipefail
DOMAIN="${1:-abselglobal.com}" ENVF=/etc/absel/absel.env
[ -s /var/lib/absel/crm.db ] || { echo "✖ No database yet: run deploy/refresh-db.sh first"; exit 1; }
grep -q '^SESSION_SECRET=.' "$ENVF" || { echo "✖ SESSION_SECRET missing in $ENVF: paste the Render settings first"; exit 1; }
sed -i 's/^STANDBY=1/# STANDBY=1 (turned off by go-live.sh)/' "$ENVF"
grep -q '^NODE_OPTIONS=' "$ENVF" || echo 'NODE_OPTIONS=--max-old-space-size=3072' >> "$ENVF"
grep -q '^HOST=' "$ENVF" || echo 'HOST=127.0.0.1' >> "$ENVF"
sed -i 's/^DATABASE_URL=.\+/DATABASE_URL=/' "$ENVF"   # never the old Neon database: this server uses its own file
IP=$(curl -fsS4 https://api.ipify.org || hostname -I | awk '{print $1}'); TEST="$(echo "$IP" | tr . -).sslip.io"
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN, www.$DOMAIN, $TEST {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000 {
		header_up -Cf-Connecting-Ip
	}
	header -Server
}
EOF
caddy validate --config /etc/caddy/Caddyfile >/dev/null && systemctl reload caddy
systemctl restart absel; sleep 6
systemctl is-active --quiet absel || { journalctl -u absel -n 40 --no-pager; exit 1; }
curl -fsS -o /dev/null -w "✔ App answers locally: HTTP %{http_code}\n" http://127.0.0.1:3000/
echo "✔ Live mode on. Point the DNS of $DOMAIN and www.$DOMAIN (A records) to $IP."
echo "  HTTPS certificates are fetched automatically once the DNS points here (usually within minutes)."
