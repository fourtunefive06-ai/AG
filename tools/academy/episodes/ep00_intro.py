# Episode 0 (Introduction to the Risk Centre): Gujarati training video, built with render.py.
#   python3 tools/academy/render.py tools/academy/episodes/ep00_intro.py /tmp/academy/cap/M2 /tmp/academy/work_00 /tmp/academy/ep00.mp4 female
# No single rule: screens captured with the M2 alert (capture.py M2). Facts only from the code:
#   public/crm/views-risk.js: KPI cards (High "Act today", Medium "Review this week", Watch "Just keep an eye", Withdrawals with alerts),
#     tabs Alerts / People by risk / Trial results, "every 2 minutes · withdrawals at once", filters, statuses New / In review / Confirmed / Dismissed,
#     note needed to confirm or dismiss, "When confirming, also" (Nothing else, Reject the open withdrawal, Block the client area, Tell the account manager),
#     "Confirming doesn't change the account by itself", score "High 30, Medium 20, Watch 10 points per open alert (max 100)",
#     trial banner ("no emails, withdrawals never held, two weeks, tune the limits, turn off in Risk rules"), "Missing data shows Not checked, never a pass",
#     High: on screen and email at once; Medium: on screen and daily summary; Watch: on screen only.
#   lib/core.js: menu badge risk_high = open High alerts; riskApprovalCheck: outside trial, approving a withdrawal with a High alert needs a reason and is logged.
from render import EP, title, center, side, screen, shot, items, cards, boxes, pad

EP.update({"no": 0, "code": "", "title": "રિસ્ક સેન્ટરની ઓળખ"})
B = boxes()
P, PL = B.get("panel", {}), B.get("panel_labels", {})

def mk(b, label, p=6):
    x, y, w, h = pad(b, p); return (x, y, w, h, label)

WHAT = [("", "સિસ્ટમ નિયમો તપાસે છે", "ટ્રેડ, પૈસા અને લોગિન: દર 2 મિનિટે. ઉપાડની વિનંતી આવે ત્યારે તરત."),
        ("", "શંકાસ્પદ વાત મળે તો એલર્ટ", "સાથે પુરાવો અને આગળનું પગલું (Suggested next step)."),
        ("red", "નિર્ણય તમારો", "સિસ્ટમ જાતે કંઈ બદલતું નથી. દરેક એલર્ટ પર એક નિર્ણય: Confirm risk કે Dismiss, નોંધ સાથે.")]
SEV = [("red", "High: આજે જ", "Act today. ટ્રાયલ મોડ બંધ થયા પછી તરત ઈમેલ પણ જાય."),
       ("", "Medium: આ અઠવાડિયે", "Review this week. ટ્રાયલ પછી દિવસમાં એક વાર સારાંશ ઈમેલ."),
       ("", "Watch: ફક્ત નજર રાખો", "Just keep an eye. ફક્ત સ્ક્રીન પર, ઈમેલ નહીં.")]
THEN = [("", "Nothing else", "ફક્ત નિર્ણય લોગમાં સચવાય."),
        ("red", "Reject the open withdrawal", "ખુલ્લો ઉપાડ રિજેક્ટ થાય (ઉપાડવાળા નિયમોમાં)."),
        ("red", "Block the client area", "ગ્રાહકનું ક્લાયન્ટ એરિયા લોગિન બંધ."),
        ("", "Tell the account manager", "ગ્રાહકના એકાઉન્ટ મેનેજરને જાણ.")]
DAY = [("red", "1. High એલર્ટ", "મેનુ પર લાલ આંકડો. આજે જ તપાસો."),
       ("", "2. Withdrawals with alerts", "જે ઉપાડ એપ્રુવલની રાહ જુએ છે, તેમાં એલર્ટ હોય તો પહેલા તપાસ."),
       ("", "3. People by risk ની ટોચ", "સૌથી વધુ સ્કોરવાળા ગ્રાહકથી શરૂ કરો."),
       ("", "4. Medium અને Watch", "Medium આ અઠવાડિયે, Watch પર નજર.")]
REM = [("", "રિસ્ક સેન્ટર શોધે છે, તમે નક્કી કરો છો", "દરેક એલર્ટ પર એક નિર્ણય: Confirm risk કે Dismiss."),
       ("red", "નોંધ વગર નિર્ણય નહીં", "શું તપાસ્યું અને ગ્રાહકે શું કહ્યું, તે લખો."),
       ("", "Not checked એટલે પાસ નહીં", "ડેટા નથી, એટલે જાતે તપાસો.")]

TOPBAR = (0, 0, 760, 300)
FILTERS = (305, 205, 1135, 152)
PANEL_TOP = (0, 0, 421, 560)
DECIDE = (0, 590, 421, 320)

BEATS = [
 (1, title("રિસ્ક સેન્ટરની ઓળખ", "Introduction · Risk Centre"), "",
  "નમસ્તે. રિસ્ક સેન્ટર તાલીમમાં આપનું સ્વાગત છે. આજે આપણે આખું રિસ્ક સેન્ટર એક વાર જોઈશું, અને તમારે દરરોજ શું કરવાનું છે, તે શીખીશું."),

 (2, center("રિસ્ક સેન્ટર શું કરે છે?", items(WHAT, 2)),
  "સિસ્ટમ દર 2 મિનિટે નિયમો તપાસે છે, અને ઉપાડ આવે ત્યારે તરત. શંકાસ્પદ વાત મળે તો પુરાવા સાથે એલર્ટ.",
  "રિસ્ક સેન્ટર દર બે મિનિટે, ગ્રાહકોના ટ્રેડ, પૈસા અને લોગિન તપાસે છે. ઉપાડ આવે, ત્યારે તરત. કંઈ શંકાસ્પદ મળે, તો પુરાવા અને સૂચન સાથે એલર્ટ બને છે."),
 (2, center("રિસ્ક સેન્ટર શું કરે છે?", items(WHAT, 3)),
  "સિસ્ટમ જાતે કંઈ બદલતું નથી. દરેક એલર્ટ પર નિર્ણય તમારો: Confirm risk કે Dismiss, નોંધ સાથે.",
  "પણ સિસ્ટમ જાતે કંઈ બદલતું નથી. દરેક એલર્ટ પર નિર્ણય તમારો છે. કન્ફર્મ રિસ્ક, અથવા ડિસમિસ, અને સાથે ટૂંકી નોંધ."),

 (3, screen(side("ક્યાં છે?", "ડાબા મેનુમાં <b>Risk</b>, પછી <b>Risk Centre</b>. લાલ આંકડો એટલે ખુલ્લા <b>High</b> એલર્ટ. અહીં 9.", "Risk › Risk Centre"),
            shot("centre.jpg", TOPBAR, [(10, 222, 56, 56, "9"), (82, 49, 212, 36, "")], maxw=1100, maxh=700)),
  "ડાબા મેનુમાં Risk › Risk Centre. Risk પર લાલ આંકડો એટલે ખુલ્લા High એલર્ટ: અહીં 9.",
  "ડાબા મેનુમાં રિસ્ક, પછી રિસ્ક સેન્ટર ખોલો. રિસ્ક પરનો લાલ આંકડો, ખુલ્લા હાઇ એલર્ટની સંખ્યા છે. અહીં નવ."),

 (4, center("ટ્રાયલ મોડ (Trial mode)", shot("centre.jpg", (305, 60, 1135, 82), [(324, 79, 1096, 41, "")], maxw=1760, maxh=200)
            + '<p style="font-size:32px;margin-top:40px;color:#33415C;line-height:1.6">અત્યારે સિસ્ટમ <b>ટ્રાયલ મોડ</b>માં છે: એલર્ટ ફક્ત સ્ક્રીન પર, ઈમેલ નહીં, અને કોઈ ઉપાડ રોકાતો નથી.<br>બે અઠવાડિયાં એલર્ટ તપાસો, પછી મેનેજર આંકડા સરખા કરીને ટ્રાયલ મોડ બંધ કરશે.</p>'),
  "ટ્રાયલ મોડમાં એલર્ટ ફક્ત સ્ક્રીન પર: ઈમેલ નહીં, ઉપાડ રોકાતો નથી. બે અઠવાડિયાં પછી Risk rules માં બંધ થાય.",
  "ઉપર પીળી પટ્ટી કહે છે: ટ્રાયલ મોડ. એટલે એલર્ટ ફક્ત સ્ક્રીન પર, કોઈ ઈમેલ નહીં, અને કોઈ ઉપાડ રોકાતો નથી. બે અઠવાડિયાં પછી, મેનેજર આંકડા સરખા કરીને ટ્રાયલ મોડ બંધ કરશે. ત્યાં સુધી પણ, દરેક એલર્ટ ધ્યાનથી તપાસો."),

 (5, center("ચાર ખાનાં: કેટલું કામ બાકી?", shot("centre.jpg", (305, 92, 1135, 158), [(324, 135, 264, 99, "High"), (601, 135, 265, 99, "Medium"), (878, 135, 264, 99, "Watch"), (1156, 135, 264, 99, "ઉપાડ")], maxw=1760, maxh=260)
            + '<p style="font-size:32px;margin-top:40px;color:#33415C">ખાના પર ક્લિક કરો, તો એ જ પ્રકારના ખુલ્લા એલર્ટની યાદી ખુલે.</p>'),
  "High, Medium, Watch: ખુલ્લા એલર્ટ. ચોથું ખાનું: એલર્ટવાળા ઉપાડ, જે એપ્રુવલની રાહ જુએ છે.",
  "ચાર ખાનાંમાં, હાઇ, મીડિયમ અને વોચના ખુલ્લા એલર્ટ, અને એલર્ટવાળા ઉપાડ, જે એપ્રુવલની રાહ જુએ છે. ખાના પર ક્લિક કરો, તો તેની યાદી ખુલે."),

 (6, center("ત્રણ સ્તર: High, Medium, Watch", items(SEV, 3)),
  "High: આજે જ. Medium: આ અઠવાડિયે. Watch: ફક્ત નજર રાખો.",
  "હાઇ એટલે આજે જ. મીડિયમ એટલે આ અઠવાડિયે. વોચ એટલે ફક્ત નજર રાખો. ટ્રાયલ મોડ પછી, હાઇનો ઈમેલ તરત જશે, અને મીડિયમનો સારાંશ દિવસમાં એક વાર."),

 (7, center("ત્રણ ટૅબ અને ફિલ્ટર", shot("centre.jpg", FILTERS, [(324, 249, 261, 35, "ત્રણ ટૅબ"), (943, 249, 477, 34, "દર 2 મિનિટે"), (324, 300, 490, 36, "સ્તર · સ્ટેટસ"), (832, 300, 516, 36, "")], maxw=1760, maxh=330)
            + '<p style="font-size:30px;margin-top:40px;color:#33415C"><b>Alerts</b> · <b>People by risk</b> · <b>Trial results</b> (છેલ્લા 30 દિવસમાં દરેક નિયમ શું શોધે, કંઈ સચવાતું નથી). <b>Check now</b> થી તરત તપાસ.</p>'),
  "ત્રણ ટૅબ: Alerts, People by risk, Trial results. નીચે સ્તર, સ્ટેટસ, નિયમ અને નામથી ફિલ્ટર.",
  "ત્રણ ટૅબ છે: એલર્ટ્સ, પીપલ બાય રિસ્ક, અને ટ્રાયલ રિઝલ્ટ્સ. ટ્રાયલ રિઝલ્ટ્સમાં, છેલ્લા ત્રીસ દિવસમાં દરેક નિયમ શું શોધત, તે દેખાય છે. નીચે, સ્તર, સ્ટેટસ, નિયમ અને નામથી શોધી શકાય."),

 (8, screen(side("એલર્ટની યાદી", "દરેક લાઇન: સ્તર, નિયમ, ગ્રાહક, શું મળ્યું, સ્ટેટસ. લાઇન પર ક્લિક કરો: જમણી બાજુ વિગત ખુલે.", "Risk › Risk Centre › Alerts"),
            shot("centre.jpg", (322, 340, 1108, 560), [mk(B["centre"]["row"], "M2 એલર્ટ", 2), (1000, 350, 420, 540, "વિગત")], maxw=1110)),
  "દરેક લાઇનમાં સ્તર, નિયમ, ગ્રાહક અને શું મળ્યું. ક્લિક કરો, તો જમણી બાજુ આખી વિગત.",
  "યાદીમાં દરેક લાઇન એક એલર્ટ છે: સ્તર, નિયમ, ગ્રાહક, અને શું મળ્યું. લાઇન પર ક્લિક કરો, તો જમણી બાજુ વિગત ખુલે."),

 (9, screen(side("વિગત: શું, કેમ, કોણ", "નિયમનું સરળ સમજૂતી, <b>Evidence</b> (પીળું: પુરાવો), <b>Suggested next step</b> (વાદળી: સૂચન), અને <b>Who</b>: ગ્રાહક, ફોન, KYC, MT5.", "Risk Centre › એલર્ટ"),
            shot("panel.png", PANEL_TOP, [mk(PL["evidence"], "", 4), mk(PL["suggested next step"], "", 4), mk(PL["who"], "", 4)], maxw=1000, maxh=730)),
  "પીળું ખાનું: પુરાવો. વાદળી ખાનું: આગળનું પગલું. નીચે Who: ગ્રાહકની માહિતી.",
  "વિગતમાં, નિયમની સરળ સમજૂતી, પીળા ખાનામાં પુરાવો, વાદળી ખાનામાં સૂચન, અને નીચે ગ્રાહકની માહિતી."),

 (10, screen(side("સ્ટેટસ: New → In review", "નવું એલર્ટ <b>New</b>. તપાસ શરૂ કરો ત્યારે <b>Assign to me</b> અને <b>In review</b>, જેથી બીજા જાણે કે તમે જુઓ છો.", "Risk Centre › એલર્ટ"),
             shot("panel.png", DECIDE, [(14, 618, 120, 32, ""), mk(P["assign"], "", 4), (325, 614, 82, 40, "")], maxw=1000, maxh=720)),
  "નવું એલર્ટ New હોય છે. તપાસ શરૂ કરો ત્યારે Assign to me અને In review દબાવો.",
  "નવું એલર્ટ ન્યૂ હોય છે. તપાસ શરૂ કરો, ત્યારે અસાઇન ટુ મી, અને ઇન રિવ્યૂ દબાવો, જેથી બીજા જાણે કે તમે જુઓ છો."),
 (10, screen(side("એક નિર્ણય", "1. <b>નોંધ</b> લખો (જરૂરી).<br>2. જોખમ હોય તો <b>When confirming, also</b>.<br>3. <b>Confirm risk</b> અથવા <b>Dismiss: not a risk</b>.", "Risk Centre › એલર્ટ"),
             shot("panel.png", DECIDE, [mk(P["note"], "1 નોંધ", 4), mk(P["then"], "2", 4), mk(P["confirm"], "", 4), mk(P["dismiss"], "3", 4)], maxw=1000, maxh=720)),
  "પહેલા નોંધ, પછી When confirming, also, પછી Confirm risk કે Dismiss: not a risk.",
  "નિર્ણય માટે, પહેલા નોંધ લખો. નોંધ વગર નિર્ણય થતો નથી. જોખમ હોય, તો વ્હેન કન્ફર્મિંગ ઓલ્સોમાં પગલું પસંદ કરો, અને કન્ફર્મ રિસ્ક દબાવો. જોખમ ન હોય, તો ડિસમિસ, નોટ અ રિસ્ક."),
 (10, center("When confirming, also: ચાર વિકલ્પ", items(THEN, 4)
             + '<p style="font-size:28px;margin-top:26px;color:#33415C">Confirm risk પોતે એકાઉન્ટ બદલતું નથી. ફક્ત તમે પસંદ કરેલું પગલું થાય, અને બધું લોગમાં સચવાય.</p>'),
  "Nothing else, Reject the open withdrawal, Block the client area, Tell the account manager. બધું લોગમાં સચવાય.",
  "ચાર વિકલ્પ છે: નથિંગ એલ્સ, રિજેક્ટ ધ ઓપન વિથડ્રોઅલ, બ્લોક ધ ક્લાયન્ટ એરિયા, અને ટેલ ધ એકાઉન્ટ મેનેજર. કન્ફર્મ રિસ્ક પોતે કંઈ બદલતું નથી. ફક્ત પસંદ કરેલું પગલું થાય, અને બધું લોગમાં સચવાય."),
 (10, screen(side("Dismiss: ખોટું એલર્ટ", "તપાસમાં બધું બરાબર હોય, તો નોંધ લખી <b>Dismiss: not a risk</b>. એક જ ગ્રાહકના એ જ નિયમના બીજા ખુલ્લા એલર્ટ પણ સાથે બંધ કરવા હોય, તો નીચેનું ખાનું ટિક કરો.", "Risk Centre › એલર્ટ"),
             shot("panel.png", DECIDE, [mk(P["dismiss"], "", 4), (20, 864, 382, 26, "")], maxw=1000, maxh=720)),
  "બધું બરાબર હોય તો નોંધ લખી Dismiss: not a risk. જરૂર હોય તો એ જ નિયમના બીજા એલર્ટ પણ સાથે.",
  "એ જ ગ્રાહકના, એ જ નિયમના બીજા ખુલ્લા એલર્ટ પણ હોય, તો નીચેનું ખાનું ટિક કરીને, સાથે ડિસમિસ કરી શકાય."),

 (11, screen(side("ઉપાડ પહેલાં રિસ્ક ચેક", "Money › Withdrawals માં <b>Approve</b> દબાવતાં દરેક નિયમનું પરિણામ: <span class='pill okp'>Passed</span> <span class='pill hi'>High alert</span> <span class='pill nc'>Not checked</span>", "Money › Withdrawals › Approve"),
             shot("check.jpg", (440, 95, 560, 505), [(459, 143, 523, 79, "Passed"), (459, 245, 523, 97, "High alert"), (459, 533, 523, 59, "Not checked")], maxh=730)),
  "Approve દબાવતાં “Risk check before approving”: દરેક નિયમ Passed, Alert કે Not checked.",
  "ઉપાડ પર એપ્રુવ દબાવતાં, રિસ્ક ચેક ખુલે છે. દરેક નિયમનું પરિણામ: લીલું પાસ્ડ, લાલ એલર્ટ, અથવા ભૂખરું નોટ ચેક્ડ."),
 (11, screen(side("Not checked એટલે પાસ નહીં", "<b>Not checked</b>: સિસ્ટમ પાસે ડેટા નથી, એટલે તમે જાતે તપાસો.<br>ટ્રાયલ મોડ પછી, High alert વાળો ઉપાડ એપ્રુવ કરવા <b>કારણ લખવું જરૂરી</b>. તે લોગમાં સચવાય.", "Money › Withdrawals › Approve"),
             shot("check.jpg", (440, 495, 560, 400), [(459, 533, 523, 59, ""), (459, 720, 523, 74, "")], maxh=730)),
  "Not checked એટલે ડેટા નથી, પાસ નહીં. ટ્રાયલ પછી High alert વાળા ઉપાડ માટે કારણ લખવું જરૂરી.",
  "નોટ ચેક્ડ એટલે પાસ નહીં. સિસ્ટમ પાસે ડેટા નથી, એટલે જાતે તપાસો. અને ટ્રાયલ મોડ પછી, હાઇ એલર્ટવાળો ઉપાડ એપ્રુવ કરવા, કારણ લખવું જરૂરી બનશે."),

 (12, screen(side("People by risk", "દરેક ખુલ્લા એલર્ટના પોઇન્ટ: <b>High 30</b>, <b>Medium 20</b>, <b>Watch 10</b>. વધુમાં વધુ 100. યાદીની ટોચથી શરૂ કરો.", "Risk › Risk Centre › People by risk"),
             shot("people.jpg", (305, 240, 1135, 440), [(325, 322, 1093, 38, "100")], maxw=1100)),
  "રિસ્ક સ્કોર: દરેક ખુલ્લા High એલર્ટના 30, Medium ના 20, Watch ના 10 પોઇન્ટ, વધુમાં વધુ 100.",
  "પીપલ બાય રિસ્કમાં, દરેક ગ્રાહકનો સ્કોર છે. હાઇ એલર્ટના ત્રીસ, મીડિયમના વીસ, વોચના દસ પોઇન્ટ, વધુમાં વધુ સો. ટોચથી શરૂ કરો."),

 (13, center("દરરોજ શું કરવું?", items(DAY, 4)),
  "પહેલા High, પછી એલર્ટવાળા ઉપાડ, પછી People by risk ની ટોચ, પછી Medium અને Watch.",
  "દરરોજ: પહેલા હાઇ એલર્ટ. પછી એલર્ટવાળા ઉપાડ. પછી પીપલ બાય રિસ્કની ટોચ. અને મીડિયમ આ અઠવાડિયે, વોચ પર નજર."),

 (14, center("યાદ રાખો", items(REM, 3)),
  "આભાર. આગળના ભાગમાં મળીશું.",
  "યાદ રાખો. સિસ્ટમ શોધે છે, નક્કી તમે કરો છો. નોંધ વગર નિર્ણય નહીં. અને નોટ ચેક્ડ એટલે પાસ નહીં. આગળના ભાગોમાં, દરેક નિયમ અલગથી શીખીશું. આભાર. આગળના ભાગમાં મળીશું."),
]

QUIZ = [
 ["મેનુમાં Risk પર લાલ 9 દેખાય છે. તેનો અર્થ શું?",
  ["9 ગ્રાહક બ્લોક થયા", "9 ખુલ્લા High એલર્ટ: આજે જ તપાસો", "9 ઉપાડ રિજેક્ટ થયા", "9 નવા નિયમ"], 1,
  "મેનુનો લાલ આંકડો ખુલ્લા High એલર્ટની સંખ્યા છે."],
 ["Confirm risk દબાવ્યું અને “When confirming, also” માં Nothing else રાખ્યું. શું થશે?",
  ["ગ્રાહક બ્લોક થશે", "ઉપાડ રિજેક્ટ થશે", "ફક્ત નિર્ણય અને નોંધ લોગમાં સચવાશે", "એકાઉન્ટ બંધ થશે"], 2,
  "Confirm risk પોતે એકાઉન્ટ બદલતું નથી: ફક્ત પસંદ કરેલું પગલું થાય."],
 ["રિસ્ક ચેકમાં એક નિયમ “Not checked” છે. તમે શું કરશો?",
  ["પાસ ગણીને આગળ વધો", "એ વાત જાતે તપાસો: સિસ્ટમ પાસે ડેટા નથી", "ઉપાડ Delete કરો", "નિયમ બંધ કરો"], 1,
  "Not checked એટલે ડેટા નથી, પાસ નહીં."],
 ["ગ્રાહક પાસે 2 ખુલ્લા High એલર્ટ છે. People by risk માં તેનો સ્કોર કેટલો?",
  ["20", "30", "60", "100"], 2,
  "દરેક ખુલ્લા High એલર્ટના 30 પોઇન્ટ: 2 × 30 = 60."],
]
