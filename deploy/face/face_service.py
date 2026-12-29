#!/usr/bin/env python3
"""Face match for the AI onboarding check. Runs only on this server, listens on 127.0.0.1 (never reachable from outside).

POST /match  {"id": "<base64 image of the ID>", "selfie": "<base64 image>"}
  -> {"ok": true, "id_faces": 1, "selfie_faces": 1, "score": 0.71, "same": true, "threshold": 0.363,
      "selfie_face_share": 0.21, "id_face_px": 96}
GET  /health -> {"ok": true}

Models (free, from the OpenCV model zoo): YuNet face detector (MIT) and SFace face recognizer (Apache 2.0).
SFace: cosine similarity >= 0.363 means "same person" (OpenCV's published threshold, 99.4% on the LFW benchmark).
We use a stricter threshold in the CRM settings; this service only reports the number.
"""
import base64, json, os, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np, cv2

MODELS = os.environ.get("FACE_MODELS", "/opt/absel/face/models")
DET = os.path.join(MODELS, "face_detection_yunet_2023mar.onnx")
REC = os.path.join(MODELS, "face_recognition_sface_2021dec.onnx")
PORT = int(os.environ.get("FACE_PORT", "8091"))
MAX_BYTES = 12 * 1024 * 1024
THRESHOLD = 0.363

recognizer = cv2.FaceRecognizerSF.create(REC, "")

def decode(b64):
    if "," in b64[:100]:
        b64 = b64.split(",", 1)[1]
    raw = base64.b64decode(b64, validate=False)
    img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("not an image")
    h, w = img.shape[:2]
    scale = 1600 / max(h, w)
    if scale < 1:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    return img

def faces(img):
    h, w = img.shape[:2]
    det = cv2.FaceDetectorYN.create(DET, "", (w, h), score_threshold=0.75, nms_threshold=0.3, top_k=20)
    _, found = det.detect(img)
    if found is None:
        return []
    # biggest first
    return sorted(list(found), key=lambda f: -(f[2] * f[3]))

def feature(img, face):
    aligned = recognizer.alignCrop(img, face)
    return recognizer.feature(aligned)

def match(id_b64, selfie_b64):
    a, b = decode(id_b64), decode(selfie_b64)
    fa, fb = faces(a), faces(b)
    out = {"ok": True, "id_faces": len(fa), "selfie_faces": len(fb), "threshold": THRESHOLD, "score": None, "same": None}
    if fb:
        h, w = b.shape[:2]
        out["selfie_face_share"] = round(float(fb[0][2] * fb[0][3]) / float(w * h), 3)
    if fa:
        out["id_face_px"] = int(min(fa[0][2], fa[0][3]))
    if fa and fb:
        score = float(recognizer.match(feature(a, fa[0]), feature(b, fb[0]), cv2.FaceRecognizerSF_FR_COSINE))
        out["score"] = round(score, 3)
        out["same"] = score >= THRESHOLD
    return out

class H(BaseHTTPRequestHandler):
    server_version = "face"
    def log_message(self, *a):  # no request logs: they would hold nothing useful and we keep images out of logs
        pass
    def reply(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        self.reply(200 if self.path == "/health" else 404, {"ok": self.path == "/health"})
    def do_POST(self):
        if self.path != "/match":
            return self.reply(404, {"ok": False})
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > MAX_BYTES * 2:
            return self.reply(413, {"ok": False, "error": "too big"})
        try:
            d = json.loads(self.rfile.read(n))
            self.reply(200, match(d["id"], d["selfie"]))
        except Exception as e:
            self.reply(422, {"ok": False, "error": str(e)[:200]})

if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), H)
    print(f"face service on 127.0.0.1:{PORT}", file=sys.stderr)
    srv.serve_forever()
