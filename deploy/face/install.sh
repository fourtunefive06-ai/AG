#!/usr/bin/env bash
# Face match service for the AI onboarding check (free, runs only on this server, 127.0.0.1:8091).
# Run as root:  bash /opt/absel/app/deploy/face/install.sh      (safe to run again)
set -euo pipefail
D=/opt/absel/face M=$D/models
apt-get -y -qq install python3-venv python3-pip >/dev/null
mkdir -p "$M"
[ -d "$D/venv" ] || python3 -m venv "$D/venv"
"$D/venv/bin/pip" install -q --upgrade pip
"$D/venv/bin/pip" install -q "opencv-python-headless>=4.9" "numpy<3"
Z=https://github.com/opencv/opencv_zoo/raw/main/models
[ -s "$M/face_detection_yunet_2023mar.onnx" ] || curl -fsSL -o "$M/face_detection_yunet_2023mar.onnx" "$Z/face_detection_yunet/face_detection_yunet_2023mar.onnx"
[ -s "$M/face_recognition_sface_2021dec.onnx" ] || curl -fsSL -o "$M/face_recognition_sface_2021dec.onnx" "$Z/face_recognition_sface/face_recognition_sface_2021dec.onnx"
# the files must be the real models, not an error page
[ "$(stat -c %s "$M/face_detection_yunet_2023mar.onnx")" -gt 100000 ] && [ "$(stat -c %s "$M/face_recognition_sface_2021dec.onnx")" -gt 1000000 ] || { echo "Model download failed"; exit 1; }
chown -R absel:absel "$D"
cat > /etc/systemd/system/absel-face.service <<EOF
[Unit]
Description=Absel face match (AI onboarding check), local only
After=network.target

[Service]
User=absel
Group=absel
Environment=FACE_MODELS=$M
Environment=FACE_PORT=8091
Environment=OMP_NUM_THREADS=1
Environment=PYTHONDONTWRITEBYTECODE=1
ExecStart=$D/venv/bin/python /opt/absel/app/deploy/face/face_service.py
Restart=always
RestartSec=3
MemoryMax=900M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadOnlyPaths=/

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now absel-face >/dev/null
systemctl restart absel-face
sleep 3
curl -fsS http://127.0.0.1:8091/health && echo " ✔ face service running on 127.0.0.1:8091"
