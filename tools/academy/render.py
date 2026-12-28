# Risk Academy video renderer (Gujarati training videos for the Risk Centre).
#   python3 tools/academy/render.py <episode.py> <capture_dir> <work_dir> <out.mp4> [female|male]
# An episode file defines EP = {"no": 2, "code": "M2", "title": "..."} and BEATS = [(scene, body_html, caption, spoken), ...],
# building body_html with the helpers below (title, center, side, shot, items, cards). Spoken text: Gujarati script only
# (write English words the way they sound, e.g. "રિસ્ક સેન્ટર"); captions may mix in the English UI names.
import asyncio, html, importlib.util, json, os, re, subprocess, sys

W, H = 1920, 1080
HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.environ.get("ACADEMY_FONT", "/tmp/academy/font/package/files/noto-sans-gujarati-")
CAP = "."  # set from argv: the capture dir of the rule (tools/academy/capture.py)
EP = {"no": 0, "code": ""}
esc = html.escape

def boxes():
    try: return json.load(open(os.path.join(CAP, "boxes.json")))
    except Exception: return {}

def pad(b, p=8):
    """A capture box {x,y,width,height} grown by p px on every side, as (x, y, w, h)."""
    return (b["x"] - p, b["y"] - p, b["width"] + 2 * p, b["height"] + 2 * p)

def shot(file, crop=None, marks=(), maxw=1060, maxh=700):
    """A screenshot from the capture dir, cropped to crop=(x,y,w,h) in CSS px, with red boxes marks=[(x,y,w,h,label)]."""
    from PIL import Image
    im = Image.open(os.path.join(CAP, file)); nw, nh = im.width / 1.5, im.height / 1.5
    cx, cy, cw, ch = crop or (0, 0, nw, nh)
    s = min(maxw / cw, maxh / ch)
    out = f'<div class="shot" style="width:{cw*s:.0f}px;height:{ch*s:.0f}px"><img src="file://{os.path.abspath(os.path.join(CAP, file))}" style="width:{nw*s:.0f}px;left:{-cx*s:.0f}px;top:{-cy*s:.0f}px">'
    for (x, y, w, h, label) in marks:
        p = 6
        out += f'<div class="mark" style="left:{(x-cx)*s-p:.0f}px;top:{(y-cy)*s-p:.0f}px;width:{w*s+2*p:.0f}px;height:{h*s+2*p:.0f}px">{"<span>"+esc(label)+"</span>" if label else ""}</div>'
    return out + "</div>"

def title(gu_title, en_title):
    return (f'<div class="title"><div class="k">ABSEL GLOBAL · રિસ્ક સેન્ટર તાલીમ</div><h1>ભાગ {EP["no"]}{" · " + EP["code"] if EP["code"] else ""}</h1>'
            f'<h3>{esc(gu_title)}</h3><div class="en">{esc(en_title)}</div><div class="bar"></div></div>')

def center(h, inner):
    return f'<div class="center"><h2>{h}</h2>{inner}</div>'

def side(h, p, path=""):
    return f'<div class="side">{f"<div class=path>{esc(path)}</div>" if path else ""}<h2>{h}</h2><p>{p}</p></div>'

def screen(side_html, shot_html):
    return f'<div class="main">{side_html}{shot_html}</div>'

def items(rows, on=99):
    """Numbered list; rows = [(cls, heading, text)], cls '' | 'red' | 'green'; items after `on` are dimmed (build-up)."""
    out = '<div class="list">'
    for i, (cls, h, p) in enumerate(rows):
        out += f'<div class="item {cls} {"" if i < on else "off"}"><div class="num">{i+1}</div><div><h3>{h}</h3><p>{p}</p></div></div>'
    return out + "</div>"

def cards(pairs, verdict="", tone=""):
    """Side-by-side cards [(label, big_text, cls)] with cls '' | 'bad' | 'ok' | 'dim', then a verdict line."""
    out = '<div class="cards">' + "".join(f'<div class="card {c}"><div class="lab">{esc(l)}</div><div class="big">{esc(b)}</div></div>' for l, b, c in pairs) + "</div>"
    if verdict:
        pill = {"bad": '<span class="pill hi">✗ Alert</span>', "ok": '<span class="pill okp">✓ બરાબર</span>', "nc": '<span class="pill nc">Not checked</span>'}.get(tone, "")
        out += f'<div class="verdict">{pill}<span>{verdict}</span></div>'
    return out

CSS = """
@font-face{font-family:G;font-weight:400;src:url(file://FONTgujarati-400-normal.woff2)}
@font-face{font-family:G;font-weight:600;src:url(file://FONTgujarati-600-normal.woff2)}
@font-face{font-family:G;font-weight:800;src:url(file://FONTgujarati-800-normal.woff2)}
@font-face{font-family:G;font-weight:400;src:url(file://FONTlatin-400-normal.woff2);unicode-range:U+0000-00FF,U+2000-206F}
@font-face{font-family:G;font-weight:600;src:url(file://FONTlatin-600-normal.woff2);unicode-range:U+0000-00FF,U+2000-206F}
@font-face{font-family:G;font-weight:800;src:url(file://FONTlatin-800-normal.woff2);unicode-range:U+0000-00FF,U+2000-206F}
*{box-sizing:border-box;margin:0}
body{width:1920px;height:1080px;font-family:G,sans-serif;background:#F3F5F9;color:#14213D;overflow:hidden;position:relative}
.top{position:absolute;left:0;right:0;top:0;height:76px;background:#14213D;color:#fff;display:flex;align-items:center;justify-content:space-between;padding:0 56px;font-size:24px}
.top b{font-weight:800}.chip{background:#D7263D;color:#fff;border-radius:999px;padding:6px 18px;font-weight:600;font-size:22px}
.cap{position:absolute;left:0;right:0;bottom:0;min-height:96px;background:rgba(20,33,61,.94);color:#fff;font-size:30px;line-height:1.45;padding:18px 70px;display:flex;align-items:center;justify-content:center;text-align:center}
.main{position:absolute;left:56px;right:56px;top:116px;bottom:136px;display:flex;gap:48px;align-items:center}
.side{width:640px;flex:none}.side h2{font-size:48px;font-weight:800;line-height:1.25;margin-bottom:22px}
.side p{font-size:30px;line-height:1.55;color:#33415C}.side .path{display:inline-block;background:#E4E9F2;border-radius:10px;padding:6px 14px;font-size:24px;font-weight:600;margin-bottom:18px}
.shot{position:relative;overflow:hidden;border-radius:16px;box-shadow:0 18px 50px rgba(20,33,61,.22);border:1px solid #D5DCE8;background:#fff;flex:none}
.shot img{position:absolute;max-width:none}
.mark{position:absolute;border:5px solid #D7263D;border-radius:12px;box-shadow:0 0 0 4px rgba(255,255,255,.9),0 0 28px rgba(215,38,61,.55)}
.mark span{position:absolute;right:-5px;top:-46px;background:#D7263D;color:#fff;font-size:22px;font-weight:600;padding:4px 12px;border-radius:8px;white-space:nowrap}
.center{position:absolute;left:80px;right:80px;top:120px;bottom:140px;display:flex;flex-direction:column;justify-content:center}
.center h2{font-size:56px;font-weight:800;margin-bottom:36px}
.cards{display:flex;gap:40px;align-items:stretch}
.card{flex:1;background:#fff;border-radius:22px;padding:34px 38px;box-shadow:0 10px 30px rgba(20,33,61,.10);border:2px solid #E1E6EF}
.card .lab{font-size:26px;color:#5A6782;margin-bottom:10px}.card .big{font-size:52px;font-weight:800}
.card.bad{border-color:#D7263D;background:#FFF4F5}.card.ok{border-color:#1A9E5C;background:#F1FBF5}.card.dim{opacity:0}
.verdict{margin-top:30px;font-size:36px;font-weight:800;display:flex;align-items:center;gap:16px}
.pill{display:inline-block;border-radius:10px;padding:4px 16px;font-size:26px;font-weight:800}
.hi{background:#FCE3E6;color:#B3132A}.okp{background:#DDF3E7;color:#137A47}.nc{background:#E7EAF0;color:#4A5570}.md{background:#FDEFD6;color:#8A5200}
.list{display:grid;gap:22px}
.item{display:flex;gap:26px;align-items:flex-start;background:#fff;border-radius:20px;padding:24px 32px;box-shadow:0 8px 24px rgba(20,33,61,.08);border:2px solid #E1E6EF}
.item.off{opacity:.28}.num{flex:none;width:58px;height:58px;border-radius:50%;background:#14213D;color:#fff;font-size:30px;font-weight:800;display:flex;align-items:center;justify-content:center}
.item h3{font-size:34px;font-weight:800;margin-bottom:6px}.item p{font-size:27px;line-height:1.5;color:#33415C}
.item.red .num{background:#D7263D}.item.green .num{background:#1A9E5C}
.title{position:absolute;inset:0;background:linear-gradient(135deg,#14213D 0%,#1D3558 60%,#2A4A7A 100%);color:#fff;display:flex;flex-direction:column;justify-content:center;padding:0 140px}
.title .k{font-size:30px;letter-spacing:2px;color:#AFC0DD;font-weight:600}.title h1{font-size:96px;font-weight:800;margin:18px 0 8px}
.title h3{font-size:54px;font-weight:600}.title .en{font-size:30px;color:#AFC0DD;margin-top:14px}
.title .bar{width:140px;height:10px;background:#D7263D;border-radius:6px;margin-top:40px}
"""

def page(body, cap, is_title=False):
    chip = f'ભાગ {EP["no"]}' + (f' · {EP["code"]}' if EP["code"] else "")
    top = "" if is_title else f'<div class="top"><span><b>Absel Global</b> · રિસ્ક સેન્ટર તાલીમ</span><span class="chip">{chip}</span></div>'
    capd = f'<div class="cap">{esc(cap)}</div>' if cap else ""
    return f"<!doctype html><html><head><meta charset=utf-8><style>{CSS.replace('FONT', FONT)}</style></head><body>{top}{body}{capd}</body></html>"

def run(*a): subprocess.run(a, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

async def frames(beats, work):
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={"width": W, "height": H})
        for i, (sc, body, cap, _) in enumerate(beats):
            f = f"{work}b{i:02d}.html"; open(f, "w").write(page(body, cap, is_title='class="title"' in body))
            await pg.goto("file://" + f); await pg.evaluate("document.fonts.ready"); await pg.wait_for_timeout(120)
            await pg.screenshot(path=f"{work}b{i:02d}.png")
        await b.close()

def voices(beats, work, spk):
    """Free neural Gujarati voice (AI4Bharat Indic-TTS FastPitch + HiFi-GAN, MIT). Model path: $ACADEMY_TTS (default /tmp/academy/gu)."""
    import numpy as np, soundfile as sf
    from TTS.utils.synthesizer import Synthesizer
    M = os.environ.get("ACADEMY_TTS", "/tmp/academy/gu") + "/"
    s = Synthesizer(tts_checkpoint=M+"fastpitch/best_model.pth", tts_config_path=M+"fastpitch/config.local.json",
                    vocoder_checkpoint=M+"hifigan/best_model.pth", vocoder_config=M+"hifigan/config.json", use_cuda=False)
    sr = s.output_sample_rate
    def trim(a, th=0.01):
        idx = np.where(np.abs(a) > th)[0]
        return a[max(idx[0]-int(.03*sr), 0): idx[-1]+int(.06*sr)] if len(idx) else a
    for i, beat in enumerate(beats):
        wav = f"{work}v{i:02d}.wav"
        if os.path.exists(wav): continue
        chunks = []
        for part in [x.strip() for x in re.split(r"(?<=[.?!])\s+", beat[3]) if x.strip()]:
            chunks += [trim(np.array(s.tts(part, speaker_name=spk, split_sentences=False), dtype=np.float32)), np.zeros(int(.32*sr), np.float32)]
        sf.write(wav, np.concatenate(chunks[:-1]), sr)

def video(beats, work, out):
    parts = []
    for i, (sc, _, _, _) in enumerate(beats):
        wav = f"{work}v{i:02d}.wav"
        d = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav])) / 1.06
        first = i == 0 or beats[i-1][0] != sc; last = i == len(beats)-1 or beats[i+1][0] != sc
        pre, post = (0.5 if first else 0.2), (0.7 if last else 0.3)
        dur = pre + d + post
        vf = "format=yuv420p,loop=-1:1,trim=duration=%.3f" % dur
        if first: vf += ",fade=t=in:st=0:d=0.35"
        if last: vf += ",fade=t=out:st=%.3f:d=0.35" % (dur - 0.35)
        tmp, fin = f"{work}p{i:02d}.tmp.mp4", f"{work}p{i:02d}.mp4"
        run("ffmpeg", "-y", "-framerate", "30", "-i", f"{work}b{i:02d}.png", "-i", wav, "-filter_complex",
            f"[0:v]{vf}[v];[1:a]atempo=1.06,aresample=48000,pan=stereo|c0=c0|c1=c0,adelay={int(pre*1000)}|{int(pre*1000)},apad,atrim=duration={dur:.3f}[a]",
            "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-crf", "20", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-r", "30",
            "-c:a", "aac", "-b:a", "128k", "-ar", "48000", tmp)
        os.replace(tmp, fin); parts.append(fin)
    open(f"{work}list.txt", "w").write("".join(f"file '{x}'\n" for x in parts))
    run("ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", f"{work}list.txt", "-c", "copy", "-movflags", "+faststart", f"{work}final.tmp.mp4")
    os.replace(f"{work}final.tmp.mp4", out)
    run("ffmpeg", "-y", "-ss", "1", "-i", out, "-frames:v", "1", "-vf", "scale=1280:-1", "-q:v", "4", out[:-4] + ".jpg")

if __name__ == "__main__":
    ep_file, CAP, work, out = sys.argv[1], sys.argv[2], sys.argv[3].rstrip("/") + "/", sys.argv[4]
    spk = sys.argv[5] if len(sys.argv) > 5 else "female"
    os.makedirs(work, exist_ok=True)
    sys.modules["render"] = sys.modules[__name__]
    spec = importlib.util.spec_from_file_location("episode", ep_file); ep = importlib.util.module_from_spec(spec); spec.loader.exec_module(ep)
    EP.update(ep.EP)
    asyncio.run(frames(ep.BEATS, work))
    if "--frames-only" in sys.argv: sys.exit(0)
    voices(ep.BEATS, work, spk)
    video(ep.BEATS, work, out)
    print("done", out, len(ep.BEATS), "beats")
