# Risk Academy: capture the real back-office screens for one rule, with element positions for the red boxes.
#   python3 tools/academy/capture.py <RULE> <outdir> [base_url]
# Needs the local server on the seeded database (see tools/academy/README.md). Writes JPEG/PNG screens + boxes.json.
# Every box is in CSS pixels of its own screenshot (screens are taken at 1440x900, device scale 1.5).
import asyncio, json, os, sys
from playwright.async_api import async_playwright

RULE, OUT = sys.argv[1].upper(), sys.argv[2].rstrip("/") + "/"
BASE = (sys.argv[3] if len(sys.argv) > 3 else "http://127.0.0.1:4807") + "/crm"
WD_RULES = {"M1", "M2", "M4", "B1", "S1", "S2"}
os.makedirs(OUT, exist_ok=True)
boxes = {}

REL = """(el, sels) => { const r0 = el.getBoundingClientRect(), o = {};
  for (const [k, s] of Object.entries(sels)) { const e = typeof s === 'string' ? el.querySelector(s) : null; if (!e) continue;
    const r = e.getBoundingClientRect(); o[k] = {x: r.left - r0.left, y: r.top - r0.top, width: r.width, height: r.height}; }
  return o; }"""

async def vbox(loc):
    return await loc.first.bounding_box() if await loc.count() else None

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        pg = await br.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=1.5)
        await pg.goto(BASE + "/"); await pg.wait_for_timeout(1200)
        await pg.fill("input[name=u]", "omar"); await pg.fill("input[name=p]", "Academy-ops-2026")
        await pg.keyboard.press("Enter"); await pg.wait_for_timeout(2500)

        # 1. Risk Centre list with the rule's alert open, and the detail panel
        await pg.goto(BASE + "/#/risk"); await pg.wait_for_timeout(2000)
        btn = pg.locator("[data-open]").filter(has_text=RULE + " ").first
        if not await btn.count(): print("no open alert for", RULE, "- extend tools/academy/seed.mjs"); sys.exit(2)
        await btn.click(); await pg.wait_for_timeout(1500)
        await pg.evaluate("window.scrollTo(0,0)"); await pg.wait_for_timeout(300)
        row = btn.locator("xpath=ancestor::tr")
        await row.scroll_into_view_if_needed(); await pg.wait_for_timeout(300)
        boxes["centre"] = {"row": await vbox(row), "detail": await vbox(pg.locator("#rkDetail"))}
        await pg.screenshot(path=OUT + "centre.jpg", quality=92)
        panel = pg.locator("#rkDetail")
        await panel.evaluate("e => { e.style.position = 'static'; e.style.maxHeight = 'none'; }")
        # sticky bars would cover the element screenshot: unstick them (screenshot only)
        await pg.evaluate("""() => document.querySelectorAll('body *').forEach(e => { const p = getComputedStyle(e).position; if (p === 'sticky' || p === 'fixed') e.style.position = 'static'; })""")
        await pg.fill("#rkDetail textarea[name=note]", "Checked: see notes in the call log.")
        boxes["panel"] = await panel.evaluate(REL, {
                                                     "form": "#rkF", "note": "#rkF textarea[name=note]", "then": "#rkF select[name=then]",
                                                     "confirm": "#rkF [data-a=confirm]", "dismiss": "#rkF [data-a=dismiss]", "assign": "#rkF [data-a=assign]"})
        await panel.screenshot(path=OUT + "panel.png")
        # labelled blocks inside the panel (EVIDENCE, SUGGESTED NEXT STEP, WHO …) by their heading text
        boxes["panel_labels"] = await panel.evaluate("""el => { const r0 = el.getBoundingClientRect(), o = {};
          el.querySelectorAll('.c-lab, div').forEach(d => { const t = (d.childNodes.length === 1 && d.textContent || '').trim();
            if (/^(Evidence|Suggested next step|Who|History|Other open alerts)/i.test(t)) { const box = d.nextElementSibling || d; const r = d.getBoundingClientRect(), b = box.getBoundingClientRect();
              o[t.toLowerCase()] = {x: r.left - r0.left, y: r.top - r0.top, width: Math.max(r.width, b.width), height: b.bottom - r.top}; } });
          return o; }""")

        # 2. People by risk
        await pg.goto(BASE + "/#/risk"); await pg.wait_for_timeout(1800)
        await pg.get_by_text("People by risk", exact=True).click(); await pg.wait_for_timeout(1200)
        await pg.screenshot(path=OUT + "people.jpg", quality=92)

        # 3. Withdrawal list + approve check (withdrawal rules only)
        if RULE in WD_RULES:
            await pg.goto(BASE + "/#/money"); await pg.wait_for_timeout(1500)
            await pg.get_by_text("Withdrawals", exact=True).first.click(); await pg.wait_for_timeout(1500)
            tag = pg.locator("span.c-tag", has_text="RISK").filter(has_text=RULE)
            if await tag.count():
                wrow = tag.first.locator("xpath=ancestor::tr")
                await wrow.scroll_into_view_if_needed(); await pg.wait_for_timeout(300)
                boxes["withdrawals"] = {"tag": await vbox(tag), "row": await vbox(wrow), "approve": await vbox(wrow.locator("[data-ok]"))}
                await pg.screenshot(path=OUT + "withdrawals.jpg", quality=92)
                if await wrow.locator("[data-ok]").count():
                    await wrow.locator("[data-ok]").first.click(); await pg.wait_for_timeout(1500)
                    item = pg.locator(".rk-check").filter(has_text=RULE + " ")
                    boxes["check"] = {"item": await vbox(item), "modal": await vbox(pg.locator(".rk-check").first.locator("xpath=ancestor::*[contains(@class,'modal') or @role='dialog'][1]"))}
                    await pg.screenshot(path=OUT + "check.jpg", quality=92)
                    await pg.keyboard.press("Escape"); await pg.wait_for_timeout(500)

        # 4. The rule's card on Risk rules (managers see the numbers; ops sees the same page read-only)
        await pg.goto(BASE + "/#/risksettings"); await pg.wait_for_timeout(1800)
        card = pg.locator(".rk-rule").filter(has_text=RULE + " ").first
        if await card.count():
            await card.scroll_into_view_if_needed(); await pg.wait_for_timeout(300)
            await card.screenshot(path=OUT + "rule.png")

        # 5. The client page with the risk pill
        await pg.goto(BASE + "/#/risk"); await pg.wait_for_timeout(1800)
        link = pg.locator("[data-open]").filter(has_text=RULE + " ").first.locator("xpath=ancestor::tr").locator("a").first
        if await link.count():
            await link.click(); await pg.wait_for_timeout(2000)
            boxes["client"] = {"pill": await vbox(pg.locator(".c-pill", has_text="Risk"))}
            await pg.screenshot(path=OUT + "client.jpg", quality=92)

        json.dump(boxes, open(OUT + "boxes.json", "w"), indent=1)
        print("captured", RULE, sorted(f for f in os.listdir(OUT)))
        await br.close()

asyncio.run(main())
