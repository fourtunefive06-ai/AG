# Episode 1 (M4 Payout to another person): Gujarati training video, built with render.py (remake of ep01_m4_legacy.py).
#   python3 tools/academy/render.py tools/academy/episodes/ep01_m4.py /tmp/academy/cap/M4 /tmp/academy/work_01 /tmp/academy/ep01.mp4 female
# Facts: lib/risk.js RULES.M4 (High, "On every withdrawal", params: {} = no numbers to set) and the withdrawal check:
#   holder = pay_fields.account_name || name; none → "Not checked" (UPI: "check it in the UPI app before paying");
#   namesMatch: lower case, letters only, words of 2+ letters; match when 2 words are shared, or 1 word when one of the
#   names is a single word. "Ramesh Kumar Patel" vs "PATEL RAMESH" → pass; vs "Suresh Shah" → High.
# RISK_NEXT.M4 in lib/core.js: "Reject the withdrawal; ask the client for a payout account in their own name."
#   Panel "When confirming, also": "Reject the open withdrawals" rejects EVERY open withdrawal of the client (lib/core.js
#   reject_withdrawal), so with W-1097 (passed) and W-1099 (UPI) also open, the video says to reject W-1098 alone in Money.
# Test case in seed.mjs: Ramesh Kumar Patel 44402, deposit $500; W-1097 $100 to "PATEL RAMESH" (no alert),
#   W-1098 $100 to "Suresh Shah" (M4 High), W-1099 $50 to UPI ramesh@okhdfc (Not checked).
# Policy not decided by the owner (not stated as a rule): whether a payout to a family member's account is ever allowed.
from render import EP, title, center, side, screen, shot, items, cards, boxes, pad

EP.update({"no": 1, "code": "M4", "title": "બીજાના નામે પૈસા ઉપાડ"})
B = boxes()
P, PL = B.get("panel", {}), B.get("panel_labels", {})

def mk(b, label, p=6):
    x, y, w, h = pad(b, p); return (x, y, w, h, label)

WHY = [("red", "એકાઉન્ટ ચોરાયેલું હોઈ શકે", "કોઈ બીજો વ્યક્તિ ગ્રાહકના નામે લોગિન કરીને પૈસા પોતાના ખાતામાં મંગાવે."),
       ("red", "મની લોન્ડરિંગ", "પૈસા એકના નામે આવે અને બીજાને જાય, તો પૈસાનો સાચો માલિક છુપાઈ જાય."),
       ("", "પૈસા ગ્રાહકના પોતાના નામે", "સિસ્ટમનું સૂચન: ગ્રાહક પાસે પોતાના નામનું ખાતું માગો.")]
MATCH = [("green", "Ramesh Kumar Patel ↔ PATEL RAMESH", "બે શબ્દ સરખા (Ramesh, Patel). ક્રમ કે કેપિટલ અક્ષરથી ફરક નથી: એલર્ટ નહીં."),
         ("red", "Ramesh Kumar Patel ↔ Suresh Shah", "એક પણ શબ્દ સરખો નથી: M4 High alert."),
         ("", "UPI ID: ramesh@okhdfc", "UPI માં ખાતાધારકનું નામ નથી હોતું: Not checked. પૈસા મોકલતાં પહેલાં UPI એપમાં નામ જાતે જુઓ.")]
CHECK = [("", "બંને નામ ધ્યાનથી સરખાવો", "ખાતાધારકનું નામ અને KYC નામ. ફક્ત સ્પેલિંગ કે ક્રમનો ફરક છે?"),
         ("", "આ ખાતું બીજા ગ્રાહકો વાપરે છે?", "એ જ ખાતું બીજા ગ્રાહક પર હોય, તો L2 એલર્ટ પણ જુઓ."),
         ("", "ગ્રાહકને ફોન કરો", "પૂછો: “આ બેંક ખાતું કોનું છે? તમારું પોતાનું છે?”"),
         ("", "પુરાવો માગો", "પાસબુક કે કેન્સલ ચેકનો ફોટો, જેમાં ખાતાધારકનું નામ દેખાય.")]
FALSE = [("green", "એ જ વ્યક્તિ, જુદું લખાણ → Dismiss", "નામમાં સ્પેલિંગની ભૂલ, કે લગ્ન પછીનું નામ, અને પુરાવો બતાવે કે ખાતું ગ્રાહકનું જ છે."),
         ("red", "ખાતું બીજા વ્યક્તિનું → Confirm risk", "ઉપાડ Reject કરો, અને ગ્રાહકને પોતાના નામનું ખાતું આપવા કહો."),
         ("", "ખાતું પરિવારના સભ્યનું", "આ ચાલે કે નહીં, તે મેનેજર નક્કી કરે. જાતે Approve કે Dismiss ન કરો.")]
REM = [("red", "બેંક ખાતાનું નામ ≠ KYC નામ", "એટલે M4 High alert. સીધું Approve ન કરો."),
       ("", "Not checked = જાતે તપાસો", "UPI હોય તો નામ UPI એપમાં જુઓ."),
       ("", "નોંધ સાથે નિર્ણય", "Confirm risk (ખોટો ઉપાડ Reject) અથવા Dismiss. બીજા સારા ઉપાડનું ધ્યાન રાખો.")]

def names(right, rc, verdict="", tone=""):
    return cards([("ગ્રાહકનું KYC નામ", "Ramesh Kumar Patel", ""), ("ઉપાડ માટેના બેંક ખાતાનું નામ", right, rc)], verdict, tone)

PANEL_TOP = (0, 0, 421, 330)
WHO = (0, 1170, 421, 270)
DECIDE = (0, 1480, 421, 300)

BEATS = [
 (1, title("બીજાના નામે પૈસા ઉપાડ", "M4 · Payout to another person"), "",
  "નમસ્તે. રિસ્ક સેન્ટર તાલીમના પહેલા ભાગમાં આપનું સ્વાગત છે. આજે આપણે એમ ફોર નિયમ શીખીશું. ગ્રાહક પોતાના નહીં, પણ બીજા કોઈના બેંક ખાતામાં પૈસા મંગાવે, ત્યારે શું કરવું."),

 (2, center("એક ઉદાહરણ: Ramesh Kumar Patel", names("Suresh Shah", "dim")),
  "ગ્રાહકનું નામ, KYC મુજબ, Ramesh Kumar Patel છે. તેણે સો ડોલરનો ઉપાડ માગ્યો છે.",
  "એક ઉદાહરણ જુઓ. ગ્રાહકનું નામ, કેવાયસી મુજબ, રમેશ કુમાર પટેલ છે. તેણે સો ડોલરનો ઉપાડ માગ્યો છે."),
 (2, center("એક ઉદાહરણ: Ramesh Kumar Patel", names("Suresh Shah", "bad", "નામ મેળ ખાતું નથી: M4 High", "bad")),
  "પણ બેંક ખાતું Suresh Shah ના નામે છે. નામ મેળ ખાતું નથી, એટલે સિસ્ટમ તરત M4 High alert આપે છે.",
  "પણ તેણે ઉપાડ માટે જે બેંક ખાતું આપ્યું છે, તે સુરેશ શાહના નામે છે. નામ મેળ ખાતું નથી. એટલે સિસ્ટમ તરત, એમ ફોર હાઇ એલર્ટ આપે છે."),

 (3, center("આ જોખમી કેમ છે?", items(WHY, 1)),
  "એક: ગ્રાહકનું એકાઉન્ટ ચોરાયેલું હોઈ શકે.",
  "આ જોખમી કેમ છે? પહેલું. ગ્રાહકનું એકાઉન્ટ ચોરાયેલું હોઈ શકે. કોઈ બીજો વ્યક્તિ લોગિન કરીને, પૈસા પોતાના ખાતામાં મંગાવે."),
 (3, center("આ જોખમી કેમ છે?", items(WHY, 2)),
  "બે: મની લોન્ડરિંગ, એટલે પૈસાનો સાચો માલિક છુપાવવો.",
  "બીજું. મની લોન્ડરિંગ. પૈસા એક વ્યક્તિના નામે આવે, અને બીજાને જાય, તો પૈસાનો સાચો માલિક છુપાઈ જાય."),
 (3, center("આ જોખમી કેમ છે?", items(WHY, 3)),
  "ત્રણ: સિસ્ટમનું સૂચન છે, ગ્રાહક પાસે પોતાના નામનું ખાતું માગો.",
  "ત્રીજું. એટલે સિસ્ટમ પણ સૂચવે છે, કે આવો ઉપાડ રિજેક્ટ કરો, અને ગ્રાહક પાસે પોતાના નામનું બેંક ખાતું માગો."),

 (4, center("સિસ્ટમ નામ કેવી રીતે સરખાવે છે?", items(MATCH, 1)),
  "દરેક ઉપાડ વખતે: બે શબ્દ સરખા હોય તો નામ મેળ ખાય. Ramesh Kumar Patel અને PATEL RAMESH: એલર્ટ નહીં.",
  "સિસ્ટમ દરેક ઉપાડ વખતે, બેંક ખાતાધારકનું નામ, અને કેવાયસી નામ સરખાવે છે. બે શબ્દ સરખા હોય, તો નામ મેળ ખાય છે. શબ્દોનો ક્રમ કે કેપિટલ અક્ષરથી ફરક નથી પડતો. એટલે રમેશ કુમાર પટેલ, અને પટેલ રમેશ, એક જ વ્યક્તિ. કોઈ એલર્ટ નહીં."),
 (4, center("સિસ્ટમ નામ કેવી રીતે સરખાવે છે?", items(MATCH, 3)),
  "Suresh Shah: એક પણ શબ્દ સરખો નથી, High alert. UPI ID માં નામ નથી, એટલે Not checked: UPI એપમાં જાતે જુઓ.",
  "પણ સુરેશ શાહમાં, એક પણ શબ્દ સરખો નથી. અહીં હાઇ એલર્ટ આવે. અને જો ઉપાડ યુપીઆઈ આઈડીથી હોય, તો તેમાં નામ હોતું નથી. ત્યારે સિસ્ટમ, નોટ ચેક્ડ, બતાવે છે. તેનો અર્થ: પૈસા મોકલતાં પહેલાં, યુપીઆઈ એપમાં ખાતાધારકનું નામ જાતે જુઓ."),
 (4, center("Risk › Risk rules: M4", shot("rule.png", None, [(14, 12, 420, 30, ""), (11, 74, 118, 20, "")], maxw=1760, maxh=330)
            + '<p style="font-size:32px;margin-top:40px;color:#33415C">આ નિયમમાં કોઈ આંકડો નથી: <b>No numbers to set</b>. ફક્ત નામ સરખાવે છે.</p>'),
  "Risk › Risk rules માં M4: High, On every withdrawal. No numbers to set: બદલવા માટે કોઈ આંકડો નથી.",
  "રિસ્ક રૂલ્સ પેજ પર, એમ ફોર નિયમ આ રીતે દેખાય છે. હાઇ, અને દરેક ઉપાડ વખતે. બીજા નિયમોની જેમ, અહીં બદલવા માટે કોઈ આંકડો નથી. સિસ્ટમ ફક્ત નામ સરખાવે છે."),

 (5, center("1. ઉપાડની યાદીમાં RISK ટૅગ · Money › Withdrawals",
            shot("withdrawals.jpg", (322, 330, 1110, 255), [mk(B["withdrawals"]["tag"], "RISK M4"), (1012, 365, 82, 16, ""), (924, 532, 140, 16, "")], maxw=1760, maxh=330)
            + '<p style="font-size:30px;margin-top:40px;color:#33415C">W-1097 <b>PATEL RAMESH</b>: ટૅગ નથી · W-1098 <b>Suresh Shah</b>: RISK M4 · W-1099 <b>UPI</b>: ટૅગ નથી, પણ Not checked</p>'),
  "Money › Withdrawals માં Ramesh ના ત્રણ ઉપાડ. ફક્ત Suresh Shah વાળા ઉપાડ પર લાલ RISK M4 ટૅગ.",
  "હવે સિસ્ટમમાં જોઈએ. મની મેનુમાં, વિથડ્રોઅલ્સ ટેબ ખોલો. રમેશ કુમાર પટેલના ત્રણ ઉપાડ છે. પટેલ રમેશ વાળા ખાતા પર કોઈ ટૅગ નથી. સુરેશ શાહ વાળા ઉપાડ પર, લાલ રિસ્ક એમ ફોર ટૅગ છે. અને યુપીઆઈ વાળા ઉપાડ પર ટૅગ નથી, પણ નામ તપાસાયું નથી."),
 (5, screen(side("2. Approve દબાવતાં રિસ્ક ચેક", "<span class='pill okp'>Passed</span> બરાબર<br><span class='pill hi'>High alert</span> ચેતવણી<br><span class='pill nc'>Not checked</span> તપાસ થઈ નથી<br>લાલ ખાનું હોય તો <b>Cancel</b>, પહેલા તપાસ."),
            shot("check.jpg", (428, 20, 568, 400), [mk(B["check"]["item"], "M4", 4)], maxh=730)),
  "Approve દબાવતાં “Risk check before approving” ખુલે છે. M4 નું ખાનું લાલ: Suresh Shah ≠ Ramesh Kumar Patel. Cancel દબાવો.",
  "એપ્રુવ બટન દબાવતાં જ, રિસ્ક ચેકનું બોક્સ ખુલે છે. લીલું એટલે બરાબર. લાલ એટલે ચેતવણી. ગ્રે એટલે તપાસ થઈ નથી. અહીં એમ ફોરનું ખાનું લાલ છે. ખાતાધારક સુરેશ શાહ, અને કેવાયસી નામ રમેશ કુમાર પટેલ, મેળ ખાતા નથી. આવા કેસમાં સીધું એપ્રુવ ન કરો. કેન્સલ દબાવો, અને પહેલા તપાસ કરો."),
 (5, screen(side("3. રિસ્ક સેન્ટરમાં એલર્ટ", "લીટીમાં જ લખેલું છે: <b>Account holder “Suresh Shah” doesn't match KYC name</b>. ક્લિક કરો, જમણી બાજુ વિગત ખુલે.", "Risk › Risk Centre"),
            shot("centre.jpg", (322, 340, 1108, 420), [mk(B["centre"]["row"], "M4 એલર્ટ", 2), (1000, 350, 420, 400, "વિગત")], maxw=1110)),
  "Risk › Risk Centre માં M4 એલર્ટ પર ક્લિક કરો. જમણી બાજુ આખી વિગત ખુલે છે.",
  "રિસ્ક મેનુમાં, રિસ્ક સેન્ટર ખોલો. એમ ફોર એલર્ટની લીટીમાં જ લખેલું છે, કે ખાતાધારક સુરેશ શાહ, કેવાયસી નામ સાથે મેળ ખાતા નથી. એલર્ટ પર ક્લિક કરો. જમણી બાજુ આખી વિગત ખુલે છે."),
 (5, screen(side("પુરાવો અને આગળનું પગલું", "<b>પીળું ખાનું:</b> Withdrawal W-1098 · $100 · Local bank, કયું નામ મેળ નથી ખાતું.<br><b>વાદળી ખાનું:</b> Reject the withdrawal; ask the client for a payout account in their own name.", "Risk › Risk Centre"),
            shot("panel.png", PANEL_TOP, [mk(PL["evidence"], "", 4), mk(PL["suggested next step"], "", 4)], maxw=1000, maxh=730)),
  "પીળામાં પુરાવો: કયો ઉપાડ, કેટલી રકમ, કયું નામ. વાદળીમાં સૂચન: ઉપાડ Reject કરો, પોતાના નામનું ખાતું માગો.",
  "પીળા ખાનામાં પુરાવો છે: કયો ઉપાડ, કેટલી રકમ, અને કયું નામ મેળ ખાતું નથી. વાદળી ખાનામાં સિસ્ટમનું સૂચન છે: ઉપાડ રિજેક્ટ કરો, અને ગ્રાહક પાસે પોતાના નામનું ખાતું માગો."),
 (5, screen(side("ગ્રાહકની વિગત", "<b>Open withdrawals:</b> W-1097 $100 · W-1098 $100 · W-1099 $50.<br>ત્રણ ઉપાડ બાકી છે, પણ M4 ફક્ત W-1098 પર.", "Risk Centre › Who"),
            shot("panel.png", WHO, [(19, 1378, 382, 42, "બાકી ઉપાડ")], maxw=1000, maxh=700)),
  "Who માં Open withdrawals: ત્રણ ઉપાડ બાકી, પણ ખોટું નામ ફક્ત W-1098 માં.",
  "પેનલમાં નીચે, હુ વિભાગમાં, ગ્રાહકની માહિતી છે. ઓપન વિથડ્રોઅલ્સમાં ત્રણ ઉપાડ બાકી છે. પણ ખોટું નામ ફક્ત એક જ ઉપાડમાં છે, સુરેશ શાહ વાળામાં. આ વાત નિર્ણય વખતે યાદ રાખજો."),
 (5, screen(side("4. ક્લાયન્ટ પેજ અને People by risk", "<b>Money requests</b> માં ત્રણ ઉપાડ, Waiting.<br><b>People by risk</b> માં Ramesh Kumar Patel: સ્કોર 30, High, નિયમ M4.", "Clients › Ramesh Kumar Patel"),
            shot("people.jpg", (305, 240, 1135, 420), [(325, 452, 1093, 44, "Ramesh Kumar Patel · M4")], maxw=1100)),
  "People by risk માં Ramesh Kumar Patel: સ્કોર 30, High, M4.",
  "ગ્રાહકના પેજ પર, મની રિક્વેસ્ટમાં, ત્રણેય ઉપાડ વેઇટિંગ દેખાય છે. અને પીપલ બાય રિસ્ક ટેબમાં, રમેશ કુમાર પટેલ, સ્કોર ત્રીસ, હાઇ, નિયમ એમ ફોર."),

 (6, center("તપાસ કેવી રીતે કરવી?", items(CHECK, 2)),
  "બંને નામ ધ્યાનથી સરખાવો. આ ખાતું બીજા ગ્રાહક પર પણ છે? તો L2 એલર્ટ જુઓ.",
  "હવે તપાસ. પહેલા બંને નામ ધ્યાનથી સરખાવો. ફક્ત સ્પેલિંગ કે ક્રમનો ફરક છે, કે ખરેખર અલગ વ્યક્તિ? પછી જુઓ, આ જ બેંક ખાતું બીજા ગ્રાહક પર પણ છે? તો એલ ટુ એલર્ટ પણ જુઓ."),
 (6, center("તપાસ કેવી રીતે કરવી?", items(CHECK, 4)),
  "ગ્રાહકને ફોન કરો: “આ બેંક ખાતું કોનું છે?” પાસબુક કે કેન્સલ ચેકનો ફોટો માગો.",
  "પછી ગ્રાહકને ફોન કરો, અને પૂછો: આ બેંક ખાતું કોનું છે? તમારું પોતાનું છે? પછી પાસબુક અથવા કેન્સલ ચેકનો ફોટો માગો, જેમાં ખાતાધારકનું નામ દેખાય."),

 (7, center("ખોટું એલર્ટ ક્યારે?", items(FALSE, 3)),
  "એ જ વ્યક્તિ, જુદું લખાણ, પુરાવો બરાબર: Dismiss. બીજા વ્યક્તિનું ખાતું: Confirm risk. પરિવારનું ખાતું: મેનેજરને પૂછો.",
  "ત્રણ કેસ સમજો. એક. ખાતું ગ્રાહકનું જ છે, નામ ફક્ત જુદી રીતે લખાયું છે, જેમ કે નામમાં સ્પેલિંગની ભૂલ, કે લગ્ન પછીનું નામ, અને પુરાવો બરાબર છે. ત્યારે ડિસમિસ, સાથે નોંધ. બે. ખાતું બીજા વ્યક્તિનું છે. ત્યારે કન્ફર્મ રિસ્ક, ઉપાડ રિજેક્ટ, અને ગ્રાહકને પોતાના નામનું ખાતું આપવા કહો. ત્રણ. ખાતું પરિવારના સભ્યનું છે. આ ચાલે કે નહીં, તે મેનેજર નક્કી કરે. જાતે એપ્રુવ કે ડિસમિસ ન કરો."),

 (8, screen(side("સિસ્ટમમાં નિર્ણય: નોંધ", "પહેલા <b>નોંધ</b> લખો: તમે શું તપાસ્યું, ગ્રાહકે શું કહ્યું, કયો પુરાવો જોયો. નોંધ વગર Confirm કે Dismiss થતું નથી.", "Risk Centre › એલર્ટ"),
            shot("panel.png", DECIDE, [mk(P["note"], "તમારી નોંધ", 4)], maxw=1000, maxh=720)),
  "પહેલા નોંધ લખો: તમે શું તપાસ્યું, ગ્રાહકે શું કહ્યું, કયો પુરાવો જોયો.",
  "હવે નિર્ણય સિસ્ટમમાં લખો. પહેલા નોંધ લખો: તમે શું તપાસ્યું, ગ્રાહકે ફોન પર શું કહ્યું, અને કયો પુરાવો જોયો. નોંધ વગર નિર્ણય થઈ શકતો નથી."),
 (8, screen(side("Confirm risk અથવા Dismiss", "<b>When confirming, also › Reject the open withdrawals</b> ગ્રાહકના <b>બધા</b> બાકી ઉપાડ Reject કરે (અહીં ત્રણેય).<br>બીજા ઉપાડ બરાબર હોય: <b>Nothing else</b> રાખી <b>Confirm risk</b>, અને W-1098 એકલો Money › Withdrawals માં <b>Reject</b>.", "Risk Centre › એલર્ટ"),
            shot("panel.png", DECIDE, [mk(P["then"], "When confirming, also", 4), mk(P["confirm"], "", 4), mk(P["dismiss"], "", 4)], maxw=1000, maxh=720)),
  "Reject the open withdrawals = બધા બાકી ઉપાડ Reject. બીજા બરાબર હોય: W-1098 એકલો Money માં Reject.",
  "ધ્યાન આપો. વ્હેન કન્ફર્મિંગ ઓલ્સો માં, રિજેક્ટ ધ ઓપન વિથડ્રોઅલ્સ પસંદ કરો, તો ગ્રાહકના બધા બાકી ઉપાડ રિજેક્ટ થાય. અહીં ત્રણેય. પણ બીજા બે ઉપાડ ખોટા નથી. એટલે નથિંગ એલ્સ રાખીને, કન્ફર્મ રિસ્ક દબાવો. અને સુરેશ શાહ વાળો ઉપાડ, એકલો, મની મેનુમાં રિજેક્ટ કરો. ખાતું ગ્રાહકનું જ હોય, તો ડિસમિસ. બધું લોગમાં સચવાય છે."),

 (9, center("યાદ રાખો", items(REM, 3)),
  "આભાર. આગળના ભાગમાં મળીશું.",
  "યાદ રાખો. બેંક ખાતાનું નામ અને કેવાયસી નામ અલગ, એટલે એમ ફોર હાઇ એલર્ટ. સીધું એપ્રુવ ન કરો. નોટ ચેક્ડ દેખાય, તો નામ જાતે તપાસો. અને નિર્ણય નોંધ સાથે લો, બીજા સારા ઉપાડનું ધ્યાન રાખીને. આભાર. આગળના ભાગમાં મળીશું."),
]

QUIZ = [
 ["ગ્રાહકનું KYC નામ Ramesh Kumar Patel છે. ઉપાડ “PATEL RAMESH” નામના ખાતામાં છે. શું દેખાશે?",
  ["M4 High alert", "કોઈ M4 એલર્ટ નહીં", "Not checked", "ખાતું બ્લોક"], 1,
  "બે શબ્દ સરખા (Ramesh, Patel): ક્રમ અને કેપિટલ અક્ષર ગણાતા નથી, એટલે નામ મેળ ખાય છે."],
 ["ઉપાડ UPI ID થી છે અને રિસ્ક ચેકમાં M4 “Not checked” દેખાય છે. તમે શું કરશો?",
  ["સીધું Approve, કારણ કે એલર્ટ નથી", "પૈસા મોકલતાં પહેલાં UPI એપમાં ખાતાધારકનું નામ જાતે જુઓ", "તરત Reject", "કશું નહીં"], 1,
  "UPI માં નામ નથી હોતું, એટલે સિસ્ટમ તપાસી શકતી નથી. Not checked = જાતે તપાસો."],
 ["ખાતું Suresh Shah નું છે અને ગ્રાહક કહે છે કે એ તેનો મિત્ર છે. શું કરશો?",
  ["Dismiss: not a risk", "નોંધ લખી Confirm risk, ઉપાડ Reject, પોતાના નામનું ખાતું માગો", "ઉપાડ Approve", "ફક્ત L2 જુઓ"], 1,
  "Suggested next step: Reject the withdrawal; ask the client for a payout account in their own name."],
 ["ગ્રાહકના ત્રણ ઉપાડ બાકી છે, પણ ખોટું નામ ફક્ત એકમાં છે. Confirm કરતી વખતે શું ધ્યાન રાખશો?",
  ["Reject the open withdrawals પસંદ કરો", "Nothing else રાખી Confirm risk, અને ખોટો ઉપાડ એકલો Money › Withdrawals માં Reject", "ત્રણેય Approve", "Dismiss"], 1,
  "Reject the open withdrawals ગ્રાહકના બધા બાકી ઉપાડ Reject કરે છે, સારા ઉપાડ પણ."],
]
