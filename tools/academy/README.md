# Risk Academy: Gujarati training videos for the Risk Centre

One video per live Risk Centre rule, for the operations team, in simple Gujarati, using the real back-office screens.
Everything is free: open-source voice (AI4Bharat Indic-TTS, MIT), Noto Sans Gujarati from npm, local test data.
Videos are shown on the **Risk Academy** page (claude.ai artifact, slug in `plan.json`) and in the back office (🎓 Academy button, bottom left), which plays the copies sent to our server by `push-media.sh`.

## Nightly run: make ONE episode (keep it to one; this is what the scheduled task follows)

1. `cd` to the repo, `git pull`. Read this file and `plan.json`. Take the **first** episode with `"status": "todo"` (list order, not number). If none: report "series complete" and stop.
2. `bash tools/academy/setup.sh` (≈10 min the first time in a fresh session: voice model ~1.5 GB, PyTorch). It seeds test data into `/tmp/academy/academy.db` and starts the local back office on port 4807. **Never** point anything at the live database; never deploy; never touch Render.
3. `python3 tools/academy/capture.py <CODE> /tmp/academy/cap/<CODE>` → screens + `boxes.json`. Look at the captured images (Read tool) before writing. If the rule has no alert, extend `seed.mjs` (see `note` in plan.json), re-run setup's seed step, capture again.
4. Write `tools/academy/episodes/epNN_<code>.py` (copy the structure of the newest episode file; helpers are in `render.py`). Facts come only from the code: `lib/risk.js` (RULES: explain, sev, when, params = default limits) and `RISK_NEXT` in `lib/core.js` (suggested next step). Never invent limits.
5. `python3 tools/academy/render.py tools/academy/episodes/epNN_<code>.py /tmp/academy/cap/<CODE> /tmp/academy/work_NN /tmp/academy/epNN.mp4 female --frames-only`, then **look at 4–5 frames** (title, a screen with red boxes, a list, the decision) and fix overlaps or text that runs out of its box. Then run it again without `--frames-only` (voice + video, ≈10 min of CPU).
6. Add to the Risk Academy artifact with `publish_files` (mode `patch`, slug from plan.json): first `list_files` and `read_file` `episodes.json`, add `"NN": {"video": "epNN.mp4", "poster": "epNN.jpg", "code": "...", "minutes": x.x, "added": "YYYY-MM-DD", "quiz": [...]}`, then publish `epNN.mp4`, `epNN.jpg`, `episodes.json`. Never re-send index.html unless the page itself changes (its source is `tools/academy/page/index.html`).
6b. Send the same three files to our server (the back-office Academy widget plays them there): `bash tools/academy/push-media.sh /tmp/academy/epNN.mp4 /tmp/academy/epNN.jpg <your updated episodes.json>`. It encrypts them with the server's public key (`media-key.pub.pem`) and pushes them to the `academy-media` branch; the server fetches it every 15 minutes. This is the only push besides `tools/academy/` on main.
7. Set the episode's status to `"done"` with `"added"` in plan.json; commit `tools/academy/` only (message "Risk Academy: episode NN (CODE)"), push to main. App code is never changed by this run, so nothing is deployed.
8. Report in 3–4 lines: episode, length, what to check, anything that needs the owner's decision.

## Episode content (5–6 minutes, ~16–22 beats)

Each beat = one still + one spoken paragraph (2–4 sentences). Order:
1. **Title** (`title(gu, en)`) + welcome, what today's rule is about in one sentence.
2. **Real-life example** in plain words (cards/list), with names and amounts from the test data.
3. **Why it is a risk for the company** (2–3 points, `items`).
4. **What exactly the system checks**: the default limits from `params`, in words ("30 દિવસમાં 70% થી વધુ…"); one case that triggers and one that does **not** (the PDF test cases are in `tools/risk-test.mjs`). Mention that managers can change the numbers in Risk › Risk rules (show `rule.png`).
5. **Where it shows** — every screen that applies, each with red boxes: Risk Centre row (`centre.jpg`), detail panel (`panel.png` + `boxes.json` → `panel_labels`), withdrawal RISK tag + approve check (`withdrawals.jpg`, `check.jpg`, withdrawal rules only), client page pill (`client.jpg`), People by risk (`people.jpg`).
6. **How to check it**: what to look at, what to ask the client on the phone (say the question in Gujarati).
7. **False alarms**: when it is safe to Dismiss, and what note to write.
8. **Decide in the system**: note → "When confirming, also" → Confirm risk / Dismiss (`panel.png` boxes `note`, `then`, `confirm`, `dismiss`).
9. **Remember**: 3 points (`items`) + "આભાર. આગળના ભાગમાં મળીશું."

Quiz: 4 multiple-choice questions `[question, [options], correct_index, why]`, practical ("what will you do?"), answers from the video.

## Language rules
- Simple spoken Gujarati, short sentences, like explaining to a new colleague. No jargon without explaining it once.
- **Spoken text: Gujarati script only** (the voice can't read Latin letters): write English words as they sound — રિસ્ક સેન્ટર, વિથડ્રોઅલ, એપ્રુવ, કન્ફર્મ રિસ્ક, ડિસમિસ; numbers in words where natural; rule codes as "એમ ટુ", "એલ વન".
- **Captions and screen text**: Gujarati, keeping the exact English names of menus and buttons as they appear in the back office (Risk › Risk Centre, Confirm risk, Dismiss: not a risk).
- Policy points not decided by the owner are not stated as rules. Pending: whether a payout to a family member's account is ever allowed (episode 1 says it is not; owner to confirm).

## Files
- `seed.mjs` — test data for every rule (same cases as `tools/risk-test.mjs`), SQLite only.
- `capture.py` — logs in as the test operations user and captures the screens for one rule.
- `render.py` — the video template (1920×1080, Absel navy/red, Noto Sans Gujarati), the free voice, and the encoder.
- `episodes/` — one script per episode. `ep01_m4_legacy.py` was made before this template (kept for its text).
- `page/index.html` — source of the Risk Academy page.
