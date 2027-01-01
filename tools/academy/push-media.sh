#!/usr/bin/env bash
# Send finished Risk Academy files to our server: encrypt each with the server's public key and push them to the
# `academy-media` branch (the server fetches it every 15 minutes). The public repo only ever holds ciphertext.
#   bash tools/academy/push-media.sh /tmp/academy/ep05.mp4 /tmp/academy/ep05.jpg /tmp/academy/episodes.json
set -euo pipefail
cd "$(dirname "$0")/../.."
PUB=tools/academy/media-key.pub.pem; [ -f "$PUB" ] || { echo "missing $PUB"; exit 1; }
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
REMOTE=$(git remote get-url origin)
if git ls-remote --exit-code --heads "$REMOTE" academy-media >/dev/null 2>&1; then git clone -q --depth 1 --branch academy-media "$REMOTE" "$W/m"
else git init -q "$W/m"; git -C "$W/m" checkout -q --orphan academy-media; git -C "$W/m" remote add origin "$REMOTE"; fi
mkdir -p "$W/m/media"
for f in "$@"; do
  name=$(basename "$f"); k=$(openssl rand -hex 32)
  openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt -in "$f" -out "$W/m/media/$name.enc" -pass "pass:$k"
  printf %s "$k" | openssl pkeyutl -encrypt -pubin -inkey "$PUB" -pkeyopt rsa_padding_mode:oaep -out "$W/m/media/$name.key"
  echo "encrypted $name"
done
cat > "$W/m/README.md" <<'T'
Encrypted Risk Academy media for the Absel back office. Only the production server holds the key. See deploy/academy-media.sh on main.
T
git -C "$W/m" add -A; git -C "$W/m" -c user.name="Absel Academy" -c user.email="academy@abselglobal.com" commit -qm "Academy media: $(for f in "$@"; do basename "$f"; done | tr '\n' ' ')"
git -C "$W/m" push -q origin academy-media
echo "pushed to academy-media"
