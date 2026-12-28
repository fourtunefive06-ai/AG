# Episode 1 (M4 Payout to another person): Gujarati training video.
# Each beat = one still (HTML rendered by Playwright) + one voice line (espeak-ng gu).
import asyncio, json, os, subprocess, html

W, H = 1920, 1080
UI = "/tmp/vid/ui/"
OUT = "/tmp/vid/ep01/"
os.makedirs(OUT, exist_ok=True)
FONT = "/tmp/vid/font/package/files/noto-sans-gujarati-"
esc = html.escape

# screenshot crops in CSS px (screens were taken at 1440x900, scale 1.5)
SHOTS = {"A": ("A_withdrawals.jpg", 1440, 900), "B": ("B_check.jpg", 1440, 900),
         "C": ("C_centre.jpg", 1440, 900), "D": ("D_panel.png", 384, 1030)}

def shot(key, crop, marks, maxw=1060, maxh=700):
    f, nw, nh = SHOTS[key]
    cx, cy, cw, ch = crop
    s = min(maxw / cw, maxh / ch)
    out = f'<div class="shot" style="width:{cw*s:.0f}px;height:{ch*s:.0f}px"><img src="file://{UI}{f}" style="width:{nw*s:.0f}px;left:{-cx*s:.0f}px;top:{-cy*s:.0f}px">'
    for i, (x, y, w, h, label) in enumerate(marks):
        p = 6
        out += f'<div class="mark" style="left:{(x-cx)*s-p:.0f}px;top:{(y-cy)*s-p:.0f}px;width:{w*s+2*p:.0f}px;height:{h*s+2*p:.0f}px">{"<span>"+esc(label)+"</span>" if label else ""}</div>'
    return out + "</div>"

CSS = f"""
@font-face{{font-family:G;font-weight:400;src:url(file://{FONT}gujarati-400-normal.woff2)}}
@font-face{{font-family:G;font-weight:600;src:url(file://{FONT}gujarati-600-normal.woff2)}}
@font-face{{font-family:G;font-weight:800;src:url(file://{FONT}gujarati-800-normal.woff2)}}
@font-face{{font-family:G;font-weight:400;src:url(file://{FONT}latin-400-normal.woff2);unicode-range:U+0000-00FF,U+2000-206F}}
@font-face{{font-family:G;font-weight:600;src:url(file://{FONT}latin-600-normal.woff2);unicode-range:U+0000-00FF,U+2000-206F}}
@font-face{{font-family:G;font-weight:800;src:url(file://{FONT}latin-800-normal.woff2);unicode-range:U+0000-00FF,U+2000-206F}}
*{{box-sizing:border-box;margin:0}}
body{{width:{W}px;height:{H}px;font-family:G,sans-serif;background:#F3F5F9;color:#14213D;overflow:hidden;position:relative}}
.top{{position:absolute;left:0;right:0;top:0;height:76px;background:#14213D;color:#fff;display:flex;align-items:center;justify-content:space-between;padding:0 56px;font-size:24px}}
.top b{{font-weight:800;letter-spacing:.3px}} .chip{{background:#D7263D;color:#fff;border-radius:999px;padding:6px 18px;font-weight:600;font-size:22px}}
.cap{{position:absolute;left:0;right:0;bottom:0;min-height:96px;background:rgba(20,33,61,.94);color:#fff;font-size:30px;line-height:1.45;padding:18px 70px;display:flex;align-items:center;justify-content:center;text-align:center}}
.main{{position:absolute;left:56px;right:56px;top:116px;bottom:136px;display:flex;gap:48px;align-items:center}}
.side{{width:640px;flex:none}} .side h2{{font-size:48px;font-weight:800;line-height:1.25;margin-bottom:22px}}
.side p{{font-size:30px;line-height:1.55;color:#33415C}} .side .path{{display:inline-block;background:#E4E9F2;border-radius:10px;padding:6px 14px;font-size:24px;font-weight:600;margin-bottom:18px;color:#14213D}}
.shot{{position:relative;overflow:hidden;border-radius:16px;box-shadow:0 18px 50px rgba(20,33,61,.22);border:1px solid #D5DCE8;background:#fff;flex:none}}
.shot img{{position:absolute;max-width:none}}
.mark{{position:absolute;border:5px solid #D7263D;border-radius:12px;box-shadow:0 0 0 4px rgba(255,255,255,.9),0 0 28px rgba(215,38,61,.55)}}
.mark span{{position:absolute;right:-5px;top:-46px;background:#D7263D;color:#fff;font-size:22px;font-weight:600;padding:4px 12px;border-radius:8px;white-space:nowrap}}
.center{{position:absolute;left:80px;right:80px;top:120px;bottom:140px;display:flex;flex-direction:column;justify-content:center}}
.center h2{{font-size:56px;font-weight:800;margin-bottom:36px}}
.cards{{display:flex;gap:40px;align-items:stretch}}
.card{{flex:1;background:#fff;border-radius:22px;padding:34px 38px;box-shadow:0 10px 30px rgba(20,33,61,.10);border:2px solid #E1E6EF}}
.card .lab{{font-size:26px;color:#5A6782;margin-bottom:10px}} .card .big{{font-size:52px;font-weight:800}}
.card.bad{{border-color:#D7263D;background:#FFF4F5}} .card.ok{{border-color:#1A9E5C;background:#F1FBF5}} .card.dim{{opacity:.0}}
.verdict{{margin-top:30px;font-size:36px;font-weight:800;display:flex;align-items:center;gap:16px}}
.pill{{display:inline-block;border-radius:10px;padding:4px 16px;font-size:26px;font-weight:800}}
.hi{{background:#FCE3E6;color:#B3132A}} .okp{{background:#DDF3E7;color:#137A47}} .nc{{background:#E7EAF0;color:#4A5570}}
.list{{display:grid;gap:22px}}
.item{{display:flex;gap:26px;align-items:flex-start;background:#fff;border-radius:20px;padding:26px 32px;box-shadow:0 8px 24px rgba(20,33,61,.08);border:2px solid #E1E6EF}}
.item.off{{opacity:.28}} .num{{flex:none;width:58px;height:58px;border-radius:50%;background:#14213D;color:#fff;font-size:30px;font-weight:800;display:flex;align-items:center;justify-content:center}}
.item h3{{font-size:34px;font-weight:800;margin-bottom:6px}} .item p{{font-size:27px;line-height:1.5;color:#33415C}}
.item.red .num{{background:#D7263D}} .item.green .num{{background:#1A9E5C}}
.title{{position:absolute;inset:0;background:linear-gradient(135deg,#14213D 0%,#1D3558 60%,#2A4A7A 100%);color:#fff;display:flex;flex-direction:column;justify-content:center;padding:0 140px}}
.title .k{{font-size:30px;letter-spacing:2px;color:#AFC0DD;font-weight:600}} .title h1{{font-size:96px;font-weight:800;margin:18px 0 8px}}
.title h3{{font-size:54px;font-weight:600}} .title .en{{font-size:30px;color:#AFC0DD;margin-top:14px}}
.title .bar{{width:140px;height:10px;background:#D7263D;border-radius:6px;margin-top:40px}}
"""

def page(body, cap, title=False):
    top = "" if title else '<div class="top"><span><b>Absel Global</b> · રિસ્ક સેન્ટર તાલીમ</span><span class="chip">ભાગ 1 · M4</span></div>'
    capd = f'<div class="cap">{esc(cap)}</div>' if cap else ""
    return f"<!doctype html><html><head><meta charset=utf-8><style>{CSS}</style></head><body>{top}{body}{capd}</body></html>"

def side(h, p, path=""):
    return f'<div class="side">{f"<div class=path>{esc(path)}</div>" if path else ""}<h2>{h}</h2><p>{p}</p></div>'

def items(rows, on):
    out = '<div class="list">'
    for i, (cls, h, p) in enumerate(rows):
        out += f'<div class="item {cls} {"" if i < on else "off"}"><div class="num">{i+1}</div><div><h3>{h}</h3><p>{p}</p></div></div>'
    return out + "</div>"

WHY = [("red", "એકાઉન્ટ ચોરાયેલું હોઈ શકે", "કોઈ બીજો વ્યક્તિ લોગિન કરીને પૈસા પોતાના ખાતામાં લઈ જાય."),
       ("red", "મની લોન્ડરિંગ", "પૈસા એકના નામે આવે અને બીજાને જાય, તો પૈસાનો સાચો માલિક છુપાઈ જાય."),
       ("", "આપણો નિયમ", "પૈસા ફક્ત ગ્રાહકના પોતાના નામના ખાતામાં જ મોકલાય.")]
DO = [("", "ગ્રાહકને ફોન કરો", "પૂછો: “આ બેંક ખાતું કોનું છે?”"),
      ("", "પુરાવો માગો", "પાસબુક અથવા કેન્સલ ચેકનો ફોટો, જેમાં ખાતાધારકનું નામ દેખાય."),
      ("green", "ખાતું ગ્રાહકનું જ છે → Dismiss", "નામ ફક્ત જુદી રીતે લખાયું છે (ટૂંકું નામ, અટક, લગ્ન પછીનું નામ) અને પુરાવો બરાબર છે."),
      ("red", "ખાતું બીજાનું છે → Confirm + Reject", "પિતા, ભાઈ, પત્ની કે મિત્રનું ખાતું ન ચાલે. ગ્રાહકને પોતાના નામનું ખાતું આપવા કહો.")]
REM = [("red", "KYC નામ ≠ બેંક ખાતાનું નામ", "એટલે High alert. સીધું Approve ન કરો."),
       ("", "પૈસા ફક્ત ગ્રાહકના પોતાના નામે", "બીજા કોઈના ખાતામાં ક્યારેય નહીં."),
       ("", "Not checked = જાતે તપાસો", "અને દરેક નિર્ણય સાથે ટૂંકી નોંધ લખો.")]

def namecards(left, right, verdict, ok, show_right=True, lab_l="ગ્રાહકનું KYC નામ", lab_r="ઉપાડ માટેના બેંક ખાતાનું નામ"):
    rc = ("ok" if ok else "bad") if show_right else "dim"
    v = ""
    if show_right:
        v = f'<div class="verdict">{"<span class=\"pill okp\">✓ મેળ ખાય છે</span>" if ok else "<span class=\"pill hi\">✗ High alert</span>"}<span>{verdict}</span></div>'
    return f'<div class="cards"><div class="card"><div class="lab">{lab_l}</div><div class="big">{esc(left)}</div></div><div class="card {rc}"><div class="lab">{lab_r}</div><div class="big">{esc(right)}</div></div></div>{v}'

# (scene, html body, caption shown, text spoken)
BEATS = [
 (1, '<div class="title"><div class="k">ABSEL GLOBAL · રિસ્ક સેન્ટર તાલીમ</div><h1>ભાગ 1 · M4</h1><h3>બીજાના નામે પૈસા ઉપાડ</h3><div class="en">Payout to another person</div><div class="bar"></div></div>',
  "",
  "નમસ્તે. રિસ્ક સેન્ટર તાલીમના પહેલા ભાગમાં આપનું સ્વાગત છે. આજે આપણે એમ ફોર નિયમ શીખીશું. ગ્રાહક પોતાના નહીં, પણ બીજા કોઈના બેંક ખાતામાં પૈસા મંગાવે, ત્યારે શું કરવું."),
 (2, '<div class="center"><h2>એક ઉદાહરણ</h2>' + namecards("Imran Khan", "Suresh Shah", "", False, show_right=False) + "</div>",
  "ગ્રાહકનું નામ, KYC મુજબ, Imran Khan છે.",
  "એક ઉદાહરણ જુઓ. ગ્રાહકનું નામ, કેવાયસી મુજબ, ઇમરાન ખાન છે."),
 (2, '<div class="center"><h2>એક ઉદાહરણ</h2>' + namecards("Imran Khan", "Suresh Shah", "નામ મેળ ખાતું નથી", False) + "</div>",
  "પણ ઉપાડ માટેનું બેંક ખાતું Suresh Shah ના નામે છે. નામ મેળ ખાતું નથી, એટલે સિસ્ટમ તરત High alert આપે છે.",
  "પણ તેણે ઉપાડ માટે જે બેંક ખાતું આપ્યું છે, તે સુરેશ શાહના નામે છે. નામ મેળ ખાતું નથી. એટલે સિસ્ટમ તરત હાઇ એલર્ટ આપે છે."),
 (3, '<div class="center"><h2>આ જોખમી કેમ છે?</h2>' + items(WHY, 1) + "</div>",
  "એક: ગ્રાહકનું એકાઉન્ટ ચોરાયેલું હોઈ શકે.",
  "આ જોખમી કેમ છે? પહેલું. ગ્રાહકનું એકાઉન્ટ ચોરાયેલું હોઈ શકે. કોઈ બીજો વ્યક્તિ લોગિન કરીને, પૈસા પોતાના ખાતામાં લઈ જાય."),
 (3, '<div class="center"><h2>આ જોખમી કેમ છે?</h2>' + items(WHY, 2) + "</div>",
  "બે: મની લોન્ડરિંગ, એટલે પૈસાનો સાચો માલિક છુપાવવો.",
  "બીજું. મની લોન્ડરિંગ. પૈસા એક વ્યક્તિના નામે આવે, અને બીજાને જાય, તો પૈસાનો સાચો માલિક છુપાઈ જાય."),
 (3, '<div class="center"><h2>આ જોખમી કેમ છે?</h2>' + items(WHY, 3) + "</div>",
  "ત્રણ: પૈસા ફક્ત ગ્રાહકના પોતાના નામના ખાતામાં જ જાય.",
  "ત્રીજું. આપણો નિયમ સ્પષ્ટ છે. પૈસા ફક્ત ગ્રાહકના પોતાના નામના ખાતામાં જ મોકલાય."),
 (4, '<div class="center"><h2>સિસ્ટમ નામ કેવી રીતે મેળવે છે?</h2>' + namecards("Ramesh Kumar Patel", "PATEL RAMESH", "શબ્દોનો ક્રમ કે કેપિટલ અક્ષર મહત્વના નથી", True) + "</div>",
  "Ramesh Kumar Patel અને PATEL RAMESH: બે શબ્દ સરખા છે, એટલે એક જ વ્યક્તિ. કોઈ એલર્ટ નહીં.",
  "સિસ્ટમ સમજદાર છે. રમેશ કુમાર પટેલ, અને પટેલ રમેશ, બંને એક જ વ્યક્તિ ગણાય. શબ્દોનો ક્રમ કે કેપિટલ અક્ષરથી ફરક નથી પડતો. બે શબ્દ સરખા હોય, તો નામ મેળ ખાય છે."),
 (4, '<div class="center"><h2>સિસ્ટમ નામ કેવી રીતે મેળવે છે?</h2>' + namecards("Ramesh Kumar Patel", "Suresh Shah", "અલગ વ્યક્તિ", False)
     + '<div class="verdict" style="margin-top:22px"><span class="pill nc">Not checked</span><span style="font-weight:600;font-size:32px">UPI ID માં નામ નથી હોતું: જાતે તપાસો</span></div></div>',
  "Suresh Shah અલગ વ્યક્તિ છે: High alert. UPI થી ઉપાડ હોય તો “Not checked” આવે, ત્યારે નામ જાતે તપાસો.",
  "પણ રમેશ કુમાર પટેલ, અને સુરેશ શાહ, આ અલગ વ્યક્તિ છે. અહીં હાઇ એલર્ટ આવે. અને જો ઉપાડ યુપીઆઈ આઈડીથી હોય, તો નામ દેખાતું નથી. ત્યારે સિસ્ટમ, નોટ ચેક્ડ, બતાવે છે. તેનો અર્થ: તમારે જાતે નામ તપાસવું."),
 (5, '<div class="main">' + side("1. ઉપાડની યાદીમાં લાલ ટૅગ", "જે ઉપાડ પર એલર્ટ હોય, તેની પાસે લાલ <b>RISK</b> ટૅગ દેખાય. અંદર નિયમના નંબર લખેલા હોય: M2, M4.", "Money › Withdrawals")
     + shot("A", (322, 215, 760, 165), [(735, 261, 75, 16, "RISK ટૅગ")], maxw=1150) + "</div>",
  "Money › Withdrawals માં, એલર્ટવાળા ઉપાડ પાસે લાલ RISK ટૅગ દેખાય છે.",
  "હવે સિસ્ટમમાં ક્યાં દેખાય છે, તે જોઈએ. મની મેનુમાં, વિથડ્રોઅલ્સ ટેબ ખોલો. જે ઉપાડ પર એલર્ટ હોય, તેની પાસે લાલ રિસ્ક ટૅગ દેખાય છે. તેમાં નિયમના નંબર લખેલા હોય છે."),
 (6, '<div class="main">' + side("2. Approve દબાવતાં રિસ્ક ચેક", "<span class='pill okp'>Passed</span> બરાબર<br><span class='pill hi'>High alert</span> ચેતવણી<br><span class='pill nc'>Not checked</span> તપાસ થઈ નથી")
     + shot("B", (445, 30, 550, 440), [(458, 365, 524, 80, "M4: નામ મેળ ખાતું નથી")], maxh=730) + "</div>",
  "Approve દબાવતાં “Risk check” બોક્સ ખુલે છે. લાલ ખાનું = ચેતવણી. આવા કેસમાં Cancel દબાવો અને પહેલા તપાસ કરો.",
  "એપ્રુવ બટન દબાવતાં જ, રિસ્ક ચેકનું બોક્સ ખુલે છે. લીલું એટલે બરાબર. લાલ એટલે ચેતવણી. ગ્રે એટલે તપાસ થઈ નથી. અહીં એમ ફોરનું ખાનું લાલ છે. ખાતાધારક સુરેશ શાહ, અને કેવાયસી નામ ઇમરાન ખાન, મેળ ખાતા નથી. આવા કેસમાં સીધું એપ્રુવ ન કરો. કેન્સલ દબાવો, અને પહેલા તપાસ કરો."),
 (7, '<div class="main">' + side("3. રિસ્ક સેન્ટરમાં આખી વિગત", "એલર્ટ પર ક્લિક કરો. જમણી બાજુ પુરાવો, આગળનું પગલું અને ગ્રાહકની માહિતી ખુલે છે.", "Risk › Risk Centre")
     + shot("C", (322, 345, 1108, 520), [(325, 760, 658, 99, "M4 એલર્ટ"), (1001, 352, 425, 92, "વિગત")], maxw=1110) + "</div>",
  "Risk › Risk Centre માં M4 એલર્ટ પર ક્લિક કરો. જમણી બાજુ આખી વિગત ખુલે છે.",
  "રિસ્ક મેનુમાં, રિસ્ક સેન્ટર ખોલો. એમ ફોર એલર્ટ પર ક્લિક કરો. જમણી બાજુ આખી વિગત ખુલે છે."),
 (7, '<div class="main">' + side("પુરાવો અને આગળનું પગલું", "<b>પીળું ખાનું:</b> કયો ઉપાડ, કેટલી રકમ, કયું નામ મેળ નથી ખાતું.<br><b>વાદળી ખાનું:</b> સિસ્ટમ સૂચવે છે કે આગળ શું કરવું.", "Risk › Risk Centre")
     + shot("C", (1005, 350, 425, 320), [(1019, 477, 382, 88, "પુરાવો"), (1019, 601, 382, 63, "આગળનું પગલું")], maxw=1000, maxh=730) + "</div>",
  "પીળા ખાનામાં પુરાવો, વાદળી ખાનામાં સિસ્ટમનું સૂચન.",
  "પીળા ખાનામાં પુરાવો છે: કયો ઉપાડ, કેટલી રકમ, અને કયું નામ મેળ ખાતું નથી. વાદળી ખાનામાં સિસ્ટમ સૂચવે છે, કે આગળ શું કરવું."),
 (8, '<div class="center"><h2>તપાસ કેવી રીતે કરવી?</h2>' + items(DO, 2) + "</div>",
  "ગ્રાહકને ફોન કરો, અને પાસબુક અથવા કેન્સલ ચેકનો ફોટો માગો.",
  "હવે તપાસ. ગ્રાહકને ફોન કરો, અને પૂછો કે આ બેંક ખાતું કોનું છે. પછી પાસબુક અથવા કેન્સલ ચેકનો ફોટો માગો, જેમાં ખાતાધારકનું નામ દેખાય."),
 (8, '<div class="center"><h2>તપાસ કેવી રીતે કરવી?</h2>' + items(DO, 4) + "</div>",
  "ખાતું ગ્રાહકનું જ હોય તો Dismiss. બીજાનું હોય તો Confirm risk અને ઉપાડ Reject.",
  "જો ખાતું ગ્રાહકનું જ છે, અને નામ ફક્ત જુદી રીતે લખાયું છે, તો ડિસમિસ. પણ જો ખાતું પિતા, ભાઈ, પત્ની કે મિત્રનું છે, તો કન્ફર્મ રિસ્ક, અને ઉપાડ રિજેક્ટ. ગ્રાહકને પોતાના નામનું ખાતું આપવા કહો."),
 (9, '<div class="main">' + side("4. સિસ્ટમમાં નિર્ણય", "પહેલા <b>નોંધ</b> લખો: તમે શું તપાસ્યું, ગ્રાહકે શું કહ્યું. નોંધ વગર નિર્ણય થઈ શકતો નથી.", "Risk Centre › એલર્ટ")
     + shot("D", (0, 574, 384, 250), [(0, 641, 382, 52, "તમારી નોંધ")], maxw=1000, maxh=720) + "</div>",
  "પહેલા નોંધ લખો: તમે શું તપાસ્યું અને ગ્રાહકે શું કહ્યું.",
  "હવે નિર્ણય સિસ્ટમમાં લખો. પહેલા નોંધ લખો: તમે શું તપાસ્યું, અને ગ્રાહકે શું કહ્યું. નોંધ વગર નિર્ણય થઈ શકતો નથી."),
 (9, '<div class="main">' + side("Confirm + Reject", "<b>When confirming, also</b> માં <b>Reject the open withdrawal</b> પસંદ કરો, પછી <b>Confirm risk</b> દબાવો.<br>ખાતું ગ્રાહકનું જ હોય તો <b>Dismiss</b>.", "Risk Centre › એલર્ટ")
     + shot("D", (0, 574, 384, 250), [(0, 729, 382, 34, "Reject the open withdrawal"), (0, 777, 109, 41, "")], maxw=1000, maxh=720) + "</div>",
  "Reject the open withdrawal પસંદ કરો અને Confirm risk દબાવો. બધું લોગમાં સચવાય છે.",
  "ખાતું બીજાનું હોય, તો, વ્હેન કન્ફર્મિંગ ઓલ્સો, માં, રિજેક્ટ ધ ઓપન વિથડ્રોઅલ, પસંદ કરો. પછી કન્ફર્મ રિસ્ક દબાવો. ઉપાડ રિજેક્ટ થશે, અને બધું લોગમાં સચવાશે. સિસ્ટમ જાતે કંઈ કરતું નથી. નિર્ણય તમારો છે."),
 (10, '<div class="center"><h2>યાદ રાખો</h2>' + items(REM, 3) + "</div>",
  "આભાર. આગળના ભાગમાં મળીશું.",
  "યાદ રાખો. કેવાયસી નામ અને બેંક ખાતાનું નામ અલગ, એટલે હાઇ એલર્ટ. પૈસા ફક્ત ગ્રાહકના પોતાના નામના ખાતામાં. અને નોટ ચેક્ડ દેખાય, તો જાતે તપાસો. આભાર. આગળના ભાગમાં મળીશું."),
]

async def render():
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={"width": W, "height": H})
        for i, (sc, body, cap, _) in enumerate(BEATS):
            f = f"{OUT}b{i:02d}.html"; open(f, "w").write(page(body, cap, title=(sc == 1)))
            await pg.goto("file://" + f); await pg.evaluate("document.fonts.ready"); await pg.wait_for_timeout(150)
            await pg.screenshot(path=f"{OUT}b{i:02d}.png")
        await b.close()

def run(*a): subprocess.run(a, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

def build():
    parts = []
    for i, (sc, _, _, say) in enumerate(BEATS):
        wav = f"{OUT}v{i:02d}.wav"
        if not os.path.exists(wav): run("espeak-ng", "-v", "gu", "-s", "170", "-w", wav, say)
        d = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav]))
        first = i == 0 or BEATS[i-1][0] != sc; last = i == len(BEATS)-1 or BEATS[i+1][0] != sc
        pre, post = (0.5 if first else 0.2), (0.7 if last else 0.3)
        dur = pre + d + post
        vf = "format=yuv420p,loop=-1:1,trim=duration=%.3f" % dur
        if first: vf += ",fade=t=in:st=0:d=0.35"
        if last: vf += ",fade=t=out:st=%.3f:d=0.35" % (dur - 0.35)
        tmp, out = f"{OUT}p{i:02d}.tmp.mp4", f"{OUT}p{i:02d}.mp4"
        run("ffmpeg", "-y", "-framerate", "30", "-i", f"{OUT}b{i:02d}.png", "-i", wav, "-filter_complex",
            f"[0:v]{vf}[v];[1:a]atempo=1.06,aresample=48000,pan=stereo|c0=c0|c1=c0,adelay={int(pre*1000)}|{int(pre*1000)},apad,atrim=duration={dur:.3f}[a]",
            "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-crf", "20", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-r", "30",
            "-c:a", "aac", "-b:a", "128k", "-ar", "48000", tmp)
        os.replace(tmp, out); parts.append(out); print(i, round(dur, 1))
    open(f"{OUT}list.txt", "w").write("".join(f"file '{x}'\n" for x in parts))
    run("ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", f"{OUT}list.txt", "-c", "copy", "-movflags", "+faststart", f"{OUT}tmp_final.mp4")
    os.replace(f"{OUT}tmp_final.mp4", "/tmp/vid/risk-training-ep01-m4-gujarati.mp4")

import sys
if "frames" in sys.argv: asyncio.run(render())
if "video" in sys.argv: build()
