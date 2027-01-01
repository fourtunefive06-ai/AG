#!/usr/bin/env bash
# Opens a one-time page https://<server>.sslip.io/upload-<random> for pasting the Render .env (settings + data copy).
# Run as root:  bash /opt/absel/app/deploy/env-upload.sh      (runs in the background, closes itself after use or 60 minutes)
set -euo pipefail
TOKEN=$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32)
IP=$(curl -fsS4 https://api.ipify.org || hostname -I | awk '{print $1}'); HOST="$(echo "$IP" | tr . -).sslip.io"
cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-upload
cat > /etc/caddy/Caddyfile <<EOF
$HOST {
	handle /upload-$TOKEN* {
		reverse_proxy 127.0.0.1:3099
	}
	handle {
		encode zstd gzip
		reverse_proxy 127.0.0.1:3000 {
			header_up -Cf-Connecting-Ip
		}
	}
}
EOF
caddy validate --config /etc/caddy/Caddyfile >/dev/null && systemctl reload caddy
( UPLOAD_TOKEN="$TOKEN" node /opt/absel/app/deploy/env-upload.js > /var/log/absel-upload.log 2>&1; cp /etc/caddy/Caddyfile.before-upload /etc/caddy/Caddyfile; systemctl reload caddy ) &
sleep 2
echo "Open this page in your browser (works once, for 60 minutes):"
echo "https://$HOST/upload-$TOKEN"
