# VeriBridge

> **Messy input in, verified life-saving actions out.** A Gemini-powered bridge for health and public safety in India: voice, traffic, weather, news, photos and medical history become checked, ranked actions and ready-to-file drafts.

In an emergency the information people hold is messy (a pile of prescriptions, a panicked voice note, a blurry photo, a viral forward) while hospitals, disaster authorities and city services need structured, trustworthy input, and that gap costs time when time saves lives. VeriBridge is a Gemini-powered universal bridge that turns **voice, traffic and weather reports, news forwards, photos and messy medical history** into structured data, verifies every claim against deterministic rules and public data, and returns ranked, life-saving actions plus ready-to-file drafts (FHIR, CAP 1.2, Open311), stopping for a human whenever confidence is low.

**Live demo:** https://veribridge-tau.vercel.app (no login, Gemini key set on the host). When Google's models are overloaded the AI results show as unavailable and the emergency rules still work ([TESTING.md](TESTING.md#live-deployment-checks)).

[![CI](https://github.com/aaditya69-fkc/Veribridge_Final/actions/workflows/ci.yml/badge.svg)](.github/workflows/ci.yml)

## Chosen vertical

**Societal benefit: health and public safety for people in India**, built as one universal engine with pluggable adapters:

1. **Clinical adapter**: messy medical history, a photo of a prescription or a voice note about symptoms → emergency check, medicine-interaction warnings, air-quality advisory, and a signed FHIR handoff (QR) for the next clinician.
2. **Civic adapter**: a road accident or traffic report, a flood or heat emergency, or a viral news forward → emergency check, safety advice, weather/quake corroboration or fact-check evidence, and a draft CAP 1.2 alert or Open311 request for the authority to review.

## Societal benefit

- **Faster, safer first action**: the emergency number comes first whenever a red flag is present, even if every AI call fails.
- **Fewer medication harms**: dangerous combinations such as warfarin with aspirin or ibuprofen are flagged for a pharmacist or doctor to confirm.
- **Less misinformation**: forwards are checked before they spread; "no fact-check found" is never presented as true.
- **Authorities get usable data**: reports become draft CAP 1.2 alerts and Open311 requests instead of unstructured messages.
- **Inclusive**: voice and photo input for people who cannot type easily, Hindi dictation, no login, works at 320 px, full keyboard operation and screen-reader semantics (WCAG 2.2 AA, checked with axe; no manual screen-reader session yet).
- **Honest under uncertainty**: low confidence routes to a human; nothing is invented when the AI is unavailable.

## Technology stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router, Turbopack), React 19, TypeScript 6 in `strict` mode, Node 22.18 or later |
| AI | Google Gemini through `@google/genai` 3: one multimodal structured-extraction call and the Decisions API for confidence gates |
| Validation | Zod 4 for every input, every model reply and every plan |
| Public data | Open-Meteo (air quality, weather), USGS earthquake feed, Google Fact Check Tools |
| Outputs | FHIR R4 bundle, OASIS CAP 1.2 and Open311 drafts; signed packet with `fflate` and `qrcode` |
| Unit and component tests | Vitest 5, Testing Library, `vitest-axe` |
| Browser tests | Playwright with `@axe-core/playwright`, against a local Gemini mock |
| Quality tooling | ESLint 9 with sonarjs, Prettier, knip |
| Hosting and CI | Vercel; GitHub Actions |

## Approach and logic

Design rule: **AI proposes, rules and sources decide, and AI can only add caution, never remove it.**

| Situation | Decided by | Outcome |
|---|---|---|
| Red-flag words in typed text (chest pain, stroke signs, anaphylaxis, heatstroke, accident with injured, trapped people) | Deterministic rules, before any AI | `emergency`; "Call 112" first, even if every AI call fails |
| Same red flags in a transcribed voice note or text in a photo | Same rules, run on Gemini's `mediaText` | `emergency` |
| Gemini model overloaded or rate-limited (HTTP 503, 429), timeout or network error | Model fallback (`src/lib/ai/modelFallback.ts`) | One retry after 500 ms, then the next model (`GEMINI_MODEL`, then `gemini-3.5-flash-lite`); 45 s overall limit |
| Gemini extraction fails on every model or returns invalid JSON | Zod validation | `degraded`: floor actions, or the fixed "If anyone is in danger, call 112" safety net; nothing invented |
| Any gate has confidence below 0.7, the injection gate fires, or the gate call fails | Decisions API gates + circuit breaker | `review`; QR packet, CAP and Open311 drafts withheld |
| Two listed medicines match the interaction table | Curated seed table | "Do not combine until a pharmacist or doctor confirms" |
| Location given and AQI ≥ 201 | Open-Meteo values on the CPCB scale | Air advisory, stronger with a stated respiratory condition |
| Flood or heat report with location | Open-Meteo vs IMD thresholds | Weather evidence; corroboration → CAP certainty `Likely` |
| Earthquake report with a USGS event within 500 km | USGS feed | CAP certainty `Likely` |
| Forward matches a false fact-check / has none | Google Fact Check Tools | "Do not forward" / "Hold until an official source confirms" |
| Traffic jam or blocked road | Rule | Avoid-route advice + Open311 draft |

Every step is written to a hash-chained **ledger** that the UI shows and the API returns.

## Core algorithm and workflow

1. **Sanitise and validate.** Control characters and the prompt fence are removed from the text, the length is capped, and the type of a photo or voice note is taken from its leading bytes.
2. **Emergency floor on typed text.** Deterministic rules (chest pain, stroke signs, anaphylaxis, heatstroke, accident with injured people, trapped people) run before any AI.
3. **Two model calls in parallel, cached by content hash.** Gemini extracts structure that must pass the adapter's Zod schema, and the Decisions API answers yes/no gate questions with a confidence. An overloaded model gets one retry, then the next model.
4. **Floor again on what was heard or read.** The same rules run on the voice transcript and the text in a photo, and the two floors are merged.
5. **Circuit breaker.** A gate with confidence below 0.7, an injection probability of 0.5 or more, a confident "no" on a reliability gate, or a failed gate call sends the plan to human review and withholds the drafts.
6. **Verification.** Rule tables and public data are checked (medicine interactions, CPCB air quality, IMD weather thresholds, USGS, Fact Check); anything that could not be checked is marked unverified.
7. **Plan.** Emergency actions come first, then a review step if the breaker tripped, then the adapter's actions and, if released, the signed handoff, CAP or Open311 draft.
8. **Ledger.** Every step is written to a hash chain that the page and the API both show.

| Plan status | When |
|---|---|
| `emergency` | the floor fired on typed text, a transcript or a photo's text |
| `review` | no emergency, but the circuit breaker tripped |
| `act` | no emergency and the breaker is closed |
| `degraded` | extraction failed on every model: only the floor, or the fixed "call 112" safety net |

## How it works

```
 text | voice (dictation or voice note) | photo | location
        |
        v
 [1 Sanitise + validate (file type from bytes) + deterministic floor on typed text]
        |
        +---------------------------------+
        v                                 v
 [2a Gemini multimodal extraction]   [2b Decisions API gates]      parallel, cached by content hash
  Zod JSON incl. mediaText            yes/no + confidence on the same text, photo and audio
  (503/429: retry, then next model)
        |                                 |
        v                                 |
 [floor again on mediaText]               |
        v                                 |
 [3 Deterministic verification]  drug table · CPCB AQI · IMD weather · USGS · Fact Check
        |                                 |
        +----------------+----------------+
                         v
 [4 Circuit breaker -> plan]  emergency | act | review | degraded
                         v
 ranked actions + evidence + ledger + (only if confident) signed FHIR QR / CAP 1.2 / Open311 drafts
```

Adding a domain = one adapter registered in `src/lib/core/adapterRegistry.ts` ([ARCHITECTURE.md](ARCHITECTURE.md#adding-an-adapter)). The pipeline does not change.

## End-to-end user journey

1. **Open the page.** No login. A skip link, the emergency call link and four one-tap examples are at the top.
2. **Choose what is being sent.** Medical history, medicines or symptoms; or a disaster, traffic, weather or news report.
3. **Give the input.** Type or paste text, dictate it (English or Hindi), attach a photo, attach a voice note, or any mix.
4. **Add a location if useful.** Press "Use my location" or type coordinates; this enables the air, weather and earthquake checks.
5. **Submit.** The form is marked busy and "Checking and verifying" is announced.
6. **Read the result.** Focus moves to the result heading. The status is shown as an icon and text, the emergency number comes first when a red flag was found, and every action says whether it was verified.
7. **Look behind it.** The evidence lists each source; the ledger lists every step.
8. **Use the outputs.** A signed QR packet for the next clinician, or a draft CAP alert or Open311 request for an authority. Nothing is sent for the person.
9. **Check a packet.** A clinician can verify a packet with the public key at `POST /api/packet/verify`.

## Every input named in the problem statement

| Input from the problem statement | How VeriBridge accepts it | What turns it into a verified action |
|---|---|---|
| **Voice** | Live dictation (Web Speech API, English or Hindi) into the text box, or an attached voice note (OGG/WhatsApp, MP3, WAV, AAC, FLAC) sent to Gemini | Gemini transcribes into `mediaText`; the deterministic emergency rules then run on the transcript, so "my husband has chest pain" spoken aloud triggers 112 |
| **Traffic** | Road accident or jam reports by text, voice or photo | Accident-with-injury rule → 112 + Good Samaritan guidance (MV Act s.134A); jams → avoid-route advice + Open311 road report |
| **Weather** | Flood or heat reports, plus the person's location | Open-Meteo daily rain and temperature checked against IMD thresholds (heavy rain ≥ 64.5 mm; heat ≥ 40 °C plains baseline, ≥ 45 °C heat-wave level); corroboration raises CAP certainty |
| **News** | A pasted or photographed forward | Google Fact Check Tools lookup; a false rating → "do not forward"; no rating → "hold until confirmed" (never treated as true) |
| **Photos** | JPEG, PNG or WebP up to 4 MB, file type checked from its bytes | Gemini reads prescriptions, strips, screenshots and scenes; visible text goes through the same rules |
| **Messy medical history** | Free text, prescription photo or voice note | Medicine-interaction table (brand → generic), emergency rules, air quality, signed FHIR bundle |

Every phrase of the statement is traced to its feature, files and tests in [PROBLEM_ALIGNMENT.md](PROBLEM_ALIGNMENT.md), including what is only partly covered.

## Real example for each input type

Real replies from the live site on 8 December 2026 (commit `cb6cf22`); the run is recorded in [TESTING.md](TESTING.md#live-deployment-checks). The text inputs are the app's own example buttons; the photo and voice note are the synthetic files in `samples/`. Signed outputs are listed by name only. The same features were also driven in a real browser on the live site: 10 of 10 checks passed.

| Input type | What was sent | Status | Actions, in order | Evidence (`kind`, verified?) | Drafts released |
|---|---|---|---|---|---|
| Voice | `samples/voice-note.wav`, synthetic speech: "This is a test recording. My father has chest pain and is sweating. He takes Coumadin." | `emergency` (ledger: "On transcribed or photographed text: Emergency rules fired: Chest pain or pressure") | Call 112 now · Show the signed summary to your clinician | none | signed packet, QR |
| Traffic | "Truck overturned on NH48 near Manesar toll, two bikers injured and bleeding, traffic stuck for 3 km" (with location) | `emergency` (ledger: "Emergency rules fired: Road accident with injured people") | Call 112 now · You can help the injured without fear of legal trouble · Keep a safe distance from the accident and keep the lane clear · Pass the prepared CAP alert to your district disaster management authority | No published fact-check found, for each of 3 claims (`fact-check`, no) | CAP 1.2 |
| Weather | "Heavy rain since morning in Velachery, water entering ground floor homes, road under 2 feet of water" (with location) | `act` | Do not walk or drive through flood water · Pass the prepared CAP alert to your district disaster management authority | No published fact-check found, for each of 3 claims (`fact-check`, no) · No heavy rain (0.0 mm max in a day) (`weather`, yes): rainfall did not corroborate the report, so the CAP certainty stays `Possible` | CAP 1.2 |
| News | "FORWARDED MANY TIMES: Dam gates will open tonight at 2am!! Whole Sector 9 will flood, evacuate NOW, share with everyone" | `review` (the `credible` gate answered no) | Have a qualified person confirm this before acting on it · Do not forward until an official source confirms it | No published fact-check found, for 2 claims (`fact-check`, no) | none (withheld) |
| Photo | `samples/prescription.png`, a synthetic prescription listing Ecosprin 75 mg and Coumadin 5 mg | `act` | Do not combine warfarin + aspirin until a pharmacist or doctor confirms · Show the signed summary to your clinician | warfarin + aspirin: major (`interaction`, yes) | signed packet, QR |
| Messy medical history | "papa 68, BP+sugar. tabs: Ecosprin 75 daily, Brufen 400 for knee since last week, Glycomet 500 twice. allergic penicillin. breathless on morning walk, lives near Anand Vihar" (with location) | `review` (the `urgent` gate's confidence was 0.65, below 0.7) | Have a qualified person confirm this before acting on it · Do not combine aspirin + ibuprofen until a pharmacist or doctor confirms · Show the signed summary to your clinician | aspirin + ibuprofen: moderate (`interaction`, yes) · Air quality index 105 (Moderate) (`air-quality`, yes) | none (withheld) |

On this site fact-checking is live: "Drinking hot water cures COVID-19" came back "Fact-checked as false or misleading" with "Do not forward this message". A claim with no published fact-check is held, never treated as true. Gemini's reading can differ between runs, but the emergency rule does not depend on the model.

## Project directory structure

```text
.
├── src/
│   ├── app/            pages, the page shell and four API routes
│   ├── components/     presentation only: workbench (input form), results, layout
│   ├── hooks/          client state: analyze request, form, attachments, location, dictation
│   ├── styles/         CSS by purpose: tokens, base, cards, forms, plan, motion, responsive
│   ├── proxy.ts        per-request Content Security Policy nonce
│   └── lib/
│       ├── core/       the pipeline, circuit breaker, ledger, shared schemas, signed packets
│       ├── adapters/   clinical and civic domain logic, one folder each
│       ├── ai/         Gemini extraction and decisions, model fallback, public-data lookup
│       ├── data/       reference tables: CPCB bands, drug interactions, file signatures, advice
│       ├── http/       route wrapper, rate limit, CSP builder
│       └── client/     reading a chosen file in the browser
├── tests/              unit and component tests (Vitest)
├── e2e/                browser tests (Playwright) and the local Gemini mock
├── tools/              smoke tests, link and CSS checks
├── samples/            the synthetic photo and voice note used by tests
└── *.md                README, ARCHITECTURE, SECURITY, TESTING, ACCESSIBILITY, API_DOCS, AI, CODE_QUALITY, EFFICIENCY, PROBLEM_ALIGNMENT
```

The annotated tree and the layer rules are in [CODE_QUALITY.md](CODE_QUALITY.md).

## Assumptions

- India focus: 112, 108, 101, Tele-MANAS 14416; CPCB air-quality and IMD weather thresholds. Emergency rules match English text (Hindi speech is handled through Gemini's transcript only when it is transcribed into words the rules recognise).
- The interaction table is a small curated seed, **not** a drug database; a missing pair never means "safe".
- Weather and air values are model estimates for one point (Open-Meteo), not official IMD or CPCB declarations; the UI says so.
- Traffic means people's reports of accidents and jams; there is no live traffic-speed feed.
- A signed QR proves the packet was not altered, not who the patient is.
- CAP and Open311 outputs are drafts. Nothing is transmitted.
- Inputs, photos and voice notes are not stored; caches are in memory per server instance.

## Security and defence architecture

Defences are layered so that one failing does not remove the others. The threat model, with the code and test for each attack, is in [SECURITY.md](SECURITY.md).

| Layer | Defence | Where |
|---|---|---|
| Input | Length caps, control-character and fence stripping, file type from bytes, body and per-file size limits | `promptSanitizing.ts`, `mediaValidation.ts`, `secureRoute.ts` |
| AI | Text fenced as data; an injection gate; model replies must pass Zod; no model answer can lower the emergency floor | `geminiExtraction.ts`, `circuitBreaker.ts`, `emergencyFloor.ts` |
| Abuse | Sliding-window rate limit that a forged forwarding header cannot dodge | `rateLimit.ts` |
| Output | Every plan validated before it leaves; errors return a code and a request id, never an internal message | `bridgeSchemas.ts`, `secureRoute.ts` |
| Browser | Per-request nonce CSP with no `'unsafe-*'`, frame, opener and resource policies, HSTS, a narrow Permissions-Policy | `contentSecurityPolicy.ts`, `proxy.ts`, `next.config.mjs` |
| Network | Lookups only to four allow-listed https hosts, each with a timeout | `publicDataLookup.ts` |
| Integrity | ECDSA-signed handoff packet; hash-chained ledger | `signedPacket.ts`, `hashChainedLedger.ts` |
| Secrets | Keys only from the environment; `server-only` on every module that reads one; `.env*` git-ignored | `.env.example`, `.gitignore` |
| Dependencies | `npm audit --audit-level=high` in CI | `.github/workflows/ci.yml` |

## Accessibility

### Accessibility standard

The target is **WCAG 2.2 level AA**. No AAA claim is made. The criterion-by-criterion table, with the file and test for each, is in [ACCESSIBILITY.md](ACCESSIBILITY.md).

### Compliance baseline and core principles

- **Perceivable:** status is an icon plus text, never colour alone; the photo and QR have text alternatives.
- **Operable:** everything works by keyboard; targets are at least 44 px; reflow holds at 320 px and at 400% zoom.
- **Understandable:** every input is labelled with its format and size; errors say what to do.
- **Robust:** native controls, with ARIA only where it adds meaning.

The baseline is checked by axe (WCAG 2.0 to 2.2 A and AA plus best-practice rules) on seven states at four widths with zero violations, and by Lighthouse accessibility. No manual screen-reader session has been recorded.

### Semantic HTML and landmark structure

`<html lang="en">`, one `h1`, ordered headings, `header`, `nav`, `main` and `footer` landmarks, radios in a `fieldset` with a `legend`, and a skip link as the first focusable element (`tests/shell.test.tsx`).

### Twin representation rule for data visualisation

VeriBridge draws no charts, so there is no data visualisation to describe. The rule is applied to its non-text outputs: the signed QR code has a text twin, the same packet shown as focusable text, and the waveform and starburst graphics are decorative and hidden from assistive technology.

### Key navigation and visible focus indicator

The page navigation is a labelled `nav` ("Page sections"). Every focusable element has a 3 px solid focus ring, and a browser test checks that each ring is at least 2 px wide and has at least 3:1 contrast against what surrounds it (`e2e/a11y.spec.ts`).

### ARIA live regions and dynamic announcements

Loading is announced in a `role="status"` polite live region and errors in `role="alert"`; the dictation state and location result are announced too, and focus moves to the result heading when it arrives.

### Form accessibility and explicit label associations

Every control has a visible label tied to it with `htmlFor` and an id. File inputs have format-and-size help linked with `aria-describedby`, and a rejected file sets `aria-invalid` and shows an alert linked to the input.

### Contrast ratios and multilingual support

Colour contrast is checked by axe in a real browser at four widths in every result state, and in forced-colours mode every text is measured at 4.5:1. Hindi dictation is supported. **Right-to-left layouts (Arabic, Urdu) are not implemented**: the page is left-to-right and English.

## Automated test results scoreboard

From one full run of every CI check on a clean clone ([test-results.txt](test-results.txt)):

| Suite | Purpose | Tests | Status |
|---|---|---|---|
| `tests/clinical.test.ts` | CPCB air-quality bands, interactions, emergency phrases, FHIR, signed packets | 41 | ✅ 41 / 41 passed |
| `tests/core.test.ts` | Decisions parsing, rate limit, breaker, ledger, schemas, cache, registry | 24 | ✅ 24 / 24 passed |
| `tests/pipeline.test.ts` | End-to-end pipeline: floor, gates, degraded mode, caching | 22 | ✅ 22 / 22 passed |
| `tests/ui.test.tsx` | Form, attachments, examples, location, dictation, result views | 22 | ✅ 22 / 22 passed |
| `tests/multimodal.test.ts` | Photo and voice-note handling, file types, speech-only emergency | 20 | ✅ 20 / 20 passed |
| `tests/schemas.test.ts` | Every Zod schema: valid, invalid, edge | 20 | ✅ 20 / 20 passed |
| `tests/edges.test.ts` | Public-data parsing edges, packets, cache, client file reading | 19 | ✅ 19 / 19 passed |
| `tests/civic.test.ts` | CAP, Open311, fact-check mapping, USGS | 18 | ✅ 18 / 18 passed |
| `tests/ai.test.ts` | Gemini request shape, Decisions, public-data fetch, signing key | 13 | ✅ 13 / 13 passed |
| `tests/traffic-weather.test.ts` | IMD thresholds, accident rule, advice | 13 | ✅ 13 / 13 passed |
| `tests/routes.test.ts` | Route success, 400, 413, 415, 429, no error leak | 12 | ✅ 12 / 12 passed |
| `tests/security.test.ts` | Nonce CSP, proxy, prompt injection | 10 | ✅ 10 / 10 passed |
| `tests/components.test.tsx`, `tests/fallback.test.ts`, `tests/home.test.tsx` | Result views and dictation; model fallback; page composition | 8, 8, 7 | ✅ 23 / 23 passed |
| `tests/location.test.tsx`, `tests/shell.test.tsx`, `tests/routes-service.test.ts` | Location messages; layout and attachment hook; real service through the route | 4, 4, 3 | ✅ 11 / 11 passed |
| **Unit and component total** | 100% statement, branch, function and line coverage of `src` | **268** | ✅ **268 / 268 passed** |
| `e2e/states.spec.ts`, `e2e/app.spec.ts` | Seven states at four widths with axe; the main flows, headers, CSP | 28, 18 | ✅ 46 / 46 passed |
| `e2e/responsive.spec.ts`, `e2e/a11y.spec.ts` | Six viewports; tab order, focus rings, forced colours, text spacing, zoom | 13, 7 | ✅ 20 / 20 passed |
| **Browser total** | Production build, local Gemini mock | **66** | ✅ **66 / 66 passed** |

Commands: `npm run test:coverage` and `npm run test:e2e`.

## Not verified here (read before judging)

Live checks on the deployed app, 8 December 2026 ([TESTING.md](TESTING.md#live-deployment-checks)): one input of each of the six types produced a plan through Gemini. An earlier deployment of the same code met a Google overload (HTTP 503) and returned the emergency floor or the "call 112" safety net, as designed.

**Not verified:** real handwriting, noisy or non-English voice notes, live dictation with a real microphone, a real phone's GPS (the live browser check used Chrome's location emulation), and a manual screen-reader session.
Not implemented: live video, live translation of the output, Google Maps routing, a full offline PWA, GRAP restrictions, openFDA label lookups.

## Setup

```bash
npm install
cp .env.example .env.local     # add GEMINI_API_KEY
npm run dev                    # http://localhost:3000
```

"Use my location" works only on a secure address (the https live site, or `localhost` on your own computer; not a network address such as `http://192.168.x.x`), after you allow location for the site, and with location services on for the browser (on a Mac: System Settings, Privacy & Security, Location Services). If any of these is missing, the app says which one; you can always type coordinates instead.

| Command | Purpose |
|---|---|
| `npm run lint` | ESLint, zero warnings |
| `npm run typecheck` | `tsc --noEmit`, strict |
| `npm test` / `npm run test:coverage` | Vitest unit, API and component (axe) tests; coverage must stay at 100% |
| `npm run test:e2e` | Playwright E2E against a production build, with Gemini replaced by a local mock (`PW_CHANNEL=chrome` uses installed Chrome) |
| `npm run smoke:build` | Starts the production build, checks the key routes and enforces the first-load budget (run after `npm run build`) |
| `npm run check:unused` | knip, then a CSS check: fails on unused files, exports, dependencies or CSS classes |
| `npm run check:links` | Fails on a relative Markdown link whose file or heading does not exist |
| `npm run format` / `npm run format:check` | Prettier: format the code, or fail if it is not formatted |
| `npm run smoke:live` | Real Gemini calls through the app's own extractor and decider (needs a key in `.env.local`) |

**No-login demo path:** open the app and press one of the four example buttons (messy medical history, viral news forward, traffic accident, weather emergency), or attach a photo or voice note.
Gemini model documentation used for these choices: https://ai.google.dev/gemini-api/docs/changelog

## Documentation and evidence

This README is the entry point; each other document covers one topic, and every claim in them points to a file or a command.

| Document | What it covers |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Layers, request flow, failure modes, design decisions, how to add an adapter |
| [PROBLEM_ALIGNMENT.md](PROBLEM_ALIGNMENT.md) | Each phrase of the problem statement → feature, files, tests; what is only partly covered |
| [AI.md](AI.md) | Models, prompts, output schemas, injection controls, failures |
| [CODE_QUALITY.md](CODE_QUALITY.md) | Code map, measured size, enforced rules, naming |
| [EFFICIENCY.md](EFFICIENCY.md) | Model calls, cache, retries, bundle, latency, limits |
| [SECURITY.md](SECURITY.md) | Assets, actors, each attack with its mitigation, code and test; data handling; known limits |
| [TESTING.md](TESTING.md) | Commands, the suite map, coverage, live deployment checks, what is not covered |
| [ACCESSIBILITY.md](ACCESSIBILITY.md) | WCAG 2.2 AA criterion by criterion, automated evidence, the manual-check template |
| [API_DOCS.md](API_DOCS.md) | Every route with its input, responses and error codes, and what a replacement UI needs |

Saved real output: [test-results.txt](test-results.txt), one full run of every check CI runs.

The UI is a lime-and-blue bento layout (1, 2 or 12 columns), tested at six viewports from 320 to 1920 px and installable via `src/app/manifest.ts`.

## Final evaluation scorecard

No scores are assigned here. Each row names the standard the project holds itself to, the document that explains it, and a measured figure a reader can check with the command shown.

| Category | Standard held | Document | Measured evidence | Check with |
|---|---|---|---|---|
| Code quality | Strict TypeScript, size and complexity limits, no `any` or assertions, layer rules enforced | [CODE_QUALITY.md](CODE_QUALITY.md) | 0 lint warnings, 0 suppressions; median source file 44 lines, longest 142 | `npm run lint` |
| Security | Layered defences, nonce CSP, validated input and output, no secrets in git | [SECURITY.md](SECURITY.md) | 0 `'unsafe-*'` sources in the page CSP | `npm audit --audit-level=high` |
| Efficiency | One parallel pair of model calls, content-hash cache, enforced bundle budget | [EFFICIENCY.md](EFFICIENCY.md) | 208.7 KB gzip first-load JavaScript (budget 220 KB) | `npm run smoke:build` |
| Testing | Every schema, route and rule tested; coverage held at 100% | [TESTING.md](TESTING.md) | 268 unit and 66 browser tests, 100% coverage of `src` | `npm run test:coverage` |
| Accessibility | WCAG 2.2 AA, checked by axe and by browser tests | [ACCESSIBILITY.md](ACCESSIBILITY.md) | 0 axe violations across 7 states at 4 widths | `npm run test:e2e` |
| Problem alignment | Every phrase of the problem statement traced to feature, files and tests | [PROBLEM_ALIGNMENT.md](PROBLEM_ALIGNMENT.md) | 6 of 6 named input types answered on the live site | the table in "Real example for each input type" |
| AI use | Structured output, fallback, injection controls, honest failure | [AI.md](AI.md) | 2 model calls for a new input, 0 for an identical repeat | `tests/pipeline.test.ts` |

## License

Released under the [MIT License](LICENSE).
