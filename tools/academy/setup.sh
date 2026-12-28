#!/usr/bin/env bash
# Risk Academy: one-time setup in a fresh session (all free: open-source voice, font from npm, local test data).
#   bash tools/academy/setup.sh        → then the local back office runs on http://127.0.0.1:4807 with the test data
set -euo pipefail
cd "$(dirname "$0")/../.."
A=/tmp/academy; mkdir -p "$A"

# 1. Gujarati font (Noto Sans Gujarati, from npm)
if [ ! -d "$A/font/package" ]; then (cd "$A" && npm pack -q @fontsource/noto-sans-gujarati@5 >/dev/null && mkdir -p font && tar xzf fontsource-noto-sans-gujarati-*.tgz -C font); fi

# 2. Free Gujarati neural voice: AI4Bharat Indic-TTS (MIT), ~1.5 GB, from GitHub releases
python3 -c "import TTS, torch, torchcodec" 2>/dev/null || pip install -q --break-system-packages coqui-tts torch torchaudio torchcodec
if [ ! -f "$A/gu/hifigan/best_model.pth" ]; then
  mkdir -p "$A/dl" && curl -sL -o "$A/dl/gu.zip" https://github.com/AI4Bharat/Indic-TTS/releases/download/v1-checkpoints-release/gu.zip
  python3 -I -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$A/dl/gu.zip" "$A" && rm -f "$A/dl/gu.zip"
fi
python3 - <<'EOF'
import json
p = "/tmp/academy/gu/fastpitch/"
c = json.load(open(p + "config.json")); c["speakers_file"] = p + "speakers.pth"
if isinstance(c.get("model_args"), dict) and "speakers_file" in c["model_args"]: c["model_args"]["speakers_file"] = c["speakers_file"]
json.dump(c, open(p + "config.local.json", "w"), indent=1)
EOF

# 3. Test data for every rule + local back office (never the live database)
rm -f "$A/academy.db"; node tools/academy/seed.mjs "$A/academy.db"
pkill -f "PORT=4807" 2>/dev/null || true
(DATABASE_URL= SESSION_SECRET=$(openssl rand -hex 24) ADMIN_USERNAME=acboss ADMIN_PASSWORD=Academy-boss-2026 DB_FILE="$A/academy.db" PORT=4807 nohup node server.js > "$A/server.log" 2>&1 &)
sleep 6; curl -s -o /dev/null -w "local back office: %{http_code}\n" http://127.0.0.1:4807/crm/
