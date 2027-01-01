#!/usr/bin/env bash
# Risk Academy videos on our server (run as root on the Hostinger server).
#   bash deploy/academy-media.sh setup   → once: makes the server's private key (/etc/absel/academy.key), prints the public key,
#                                           installs a timer that fetches new videos every 15 minutes
#   bash deploy/academy-media.sh sync    → fetch the `academy-media` branch and decrypt new files into /var/lib/absel/academy
# Videos travel encrypted (AES-256 per file, key wrapped with the server's RSA public key), so the public GitHub repo
# only ever holds ciphertext. Only this server can read them.
set -euo pipefail
KEY=/etc/absel/academy.key OUT=/var/lib/absel/academy SRC=/var/lib/absel/academy-src REPO=https://github.com/fourtunefive06-ai/AG.git
case "${1:-sync}" in
  setup)
    [ -f "$KEY" ] || { umask 077; openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$KEY"; }
    chmod 600 "$KEY"; install -d -o absel -g absel -m 750 "$OUT"
    cat > /etc/systemd/system/absel-academy.service <<UNIT
[Unit]
Description=Fetch Risk Academy videos
[Service]
Type=oneshot
ExecStart=/bin/bash /opt/absel/app/deploy/academy-media.sh sync
UNIT
    cat > /etc/systemd/system/absel-academy.timer <<UNIT
[Unit]
Description=Fetch Risk Academy videos every 15 minutes
[Timer]
OnBootSec=2min
OnUnitActiveSec=15min
[Install]
WantedBy=timers.target
UNIT
    systemctl daemon-reload; systemctl enable --now absel-academy.timer >/dev/null
    echo "----- public key (safe to share; goes into tools/academy/media-key.pub.pem) -----"
    openssl pkey -in "$KEY" -pubout ;;
  sync)
    [ -f "$KEY" ] || { echo "run setup first"; exit 1; }
    if ! git ls-remote --exit-code --heads "$REPO" academy-media >/dev/null 2>&1; then echo "no academy-media branch yet"; exit 0; fi
    if [ -d "$SRC/.git" ]; then git -C "$SRC" fetch -q --depth 1 origin academy-media && git -C "$SRC" reset -q --hard FETCH_HEAD
    else rm -rf "$SRC"; git clone -q --depth 1 --branch academy-media "$REPO" "$SRC"; fi
    install -d -o absel -g absel -m 750 "$OUT"; n=0
    for enc in "$SRC"/media/*.enc; do
      [ -e "$enc" ] || continue
      name=$(basename "$enc" .enc); case "$name" in ep[0-9][0-9].mp4|ep[0-9][0-9][0-9].mp4|ep[0-9][0-9].jpg|ep[0-9][0-9][0-9].jpg|episodes.json) ;; *) continue ;; esac
      sum=$(sha256sum "$enc" | cut -c1-64); [ "$(cat "$OUT/.$name.sum" 2>/dev/null)" = "$sum" ] && continue
      k=$(openssl pkeyutl -decrypt -inkey "$KEY" -pkeyopt rsa_padding_mode:oaep -in "$SRC/media/$name.key")
      openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -in "$enc" -out "$OUT/.$name.tmp" -pass "pass:$k"
      mv "$OUT/.$name.tmp" "$OUT/$name"; echo "$sum" > "$OUT/.$name.sum"; chown absel:absel "$OUT/$name"; chmod 640 "$OUT/$name"; n=$((n+1))
    done
    echo "academy: $n new file(s)" ;;
esac
