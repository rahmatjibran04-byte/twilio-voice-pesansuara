# PesanSuara

**An Indonesian voice AI ordering hotline for a fictional dessert shop, built with Twilio Conversation Relay + Google Gemini.**

A caller phones in, speaks their order in Bahasa Indonesia, and the agent takes the order, asks for the delivery address, confirms it, and saves the order as JSON. Track 1 entry for the Twilio Voice AI Hackathon.

## Verified results

Everything below was actually run and observed on 5 Dec 2026 — nothing here is claimed from a live call, because no live call has happened yet (see [What is NOT tested yet](#what-is-not-tested-yet)).

| Check | Result | Evidence |
| --- | --- | --- |
| `npm test` (unit + integration) | **5/5 PASS, 0 fail** | [test/TEST-REPORT.md](test/TEST-REPORT.md) |
| End-to-end demo flow (mock Twilio client over real WS `/relay`) | **PASS** — order → address → confirm, server sends `end` | [test/TEST-REPORT.md](test/TEST-REPORT.md) |
| Demo order saved | **DM-0001, total Rp60.000** (2× Cheese Cake Blueberry @ Rp25.000 = Rp50.000 + Rp10.000 delivery) | [test/TEST-REPORT.md](test/TEST-REPORT.md) |
| `POST /voice` TwiML | **Valid**, contains `<ConversationRelay>` + `wss://`, **no `welcomeGreeting`** (double-greeting bug fixed) | [test/TEST-REPORT.md](test/TEST-REPORT.md) |
| `GET /health` | **200 `{"ok":true}`** | [test/TEST-REPORT.md](test/TEST-REPORT.md) |
| Demo transcript (verbatim from server log) | Caller: "Saya mau pesan 2 slice cheese cake blueberry" → Agent: "…total Rp60.000. Boleh sebutkan alamat antarnya?" → Caller: "Jl. Sudirman No. 12 Pekanbaru" → Agent: "…Apakah sudah benar?" → Caller: "Ya, benar" → Agent: "Pesanan Anda sudah dikonfirmasi. Nomor pesanan DM-0001. Total Rp60.000." | [test/TEST-REPORT.md](test/TEST-REPORT.md) |

All tests run against a deterministic mock LLM — no API key, no cost, no network calls to Gemini or Twilio during testing.

## How it works

```
Caller ──phone──▶ Twilio ──POST /voice──▶ PesanSuara (Express)
                                        └─▶ TwiML <ConversationRelay url="wss://…/relay">
Caller ──voice──▶ Twilio ──WebSocket /relay──▶ src/relay.js
                                        ├─ setup   → sends the one greeting (text message)
                                        ├─ prompt  → transcribed speech (last=true only)
                                        └─ end     → sent back when the order is confirmed
                                    src/agent.js (state machine)
                                        ├─ LLM: Gemini (gemini-2.0-flash) or mock
                                        ├─ tools: get_menu / take_order / confirm_order
                                        └─ address capture when awaiting === 'address'
                                    src/orders.js ──▶ data/orders.json
```

Key design decisions:

- **One greeting only.** The `<ConversationRelay>` TwiML deliberately has no `welcomeGreeting` attribute — the agent sends the greeting once over the WebSocket when `setup` arrives. An earlier version had both and callers would have heard the greeting twice.
- **LLM is swappable.** With `GEMINI_API_KEY` set, the agent uses real Gemini function calling; without it, a deterministic keyword-based mock runs instead, so the full flow works (and is tested) with zero cost.
- **Orders are plain JSON.** `data/orders.json` is the order store. Order numbers are sequential (`DM-0001`, `DM-0002`, …). Delivery is a flat Rp10.000, gratis ongkir bila subtotal ≥ Rp100.000.
- **Indonesian first.** STT/TTS language is `id-ID` (Google), the system prompt and all spoken replies are Bahasa Indonesia, and STT hints include the menu names (`cheese cake, brownies lumer, puding karamel, es kopi gula aren, Dapur Manis`).

See [ARCHITECTURE.md](ARCHITECTURE.md) for the call flow, the agent state machine, and the Conversation Relay WebSocket message formats.

## Run it

Requirements: Node.js ≥ 18.

```bash
npm install
cp .env.example .env   # then fill in GEMINI_API_KEY (optional — mock runs without it)
npm start              # listens on PORT (default 3000): POST /voice, WS /relay
npm test               # 5 tests, mock LLM, no key needed
```

For a public WebSocket URL (Twilio needs a `wss://` endpoint it can reach), expose the local server with ngrok or equivalent and set `PUBLIC_WSS_URL`:

```bash
ngrok http 3000
# then in .env: PUBLIC_WSS_URL=wss://<your-ngrok-host>/relay
```

Check it is alive: `curl http://localhost:3000/health` → `{"ok":true}`.

## Connect Twilio (planned for January 2027)

No Twilio account exists yet — these are the steps to take when the trial is created:

1. Create a Twilio trial account (trial lasts 30 days, so do this close to when live testing starts).
2. Get a phone number in the Twilio console.
3. Point the number's **Voice webhook** to `https://<your-public-host>/voice` (HTTP POST). The server answers with the `<ConversationRelay>` TwiML pointing at `PUBLIC_WSS_URL`.
4. Set `PUBLIC_WSS_URL=wss://<your-public-host>/relay` in `.env` and restart the server.
5. Call the number and order 2 slices of Cheese Cake Blueberry — the expected result is order DM-0001 at Rp60.000, exactly as in the tested demo flow.

## What is NOT tested yet

Honest list — do not treat any of these as done:

- A real Twilio call (live number, real Conversation Relay).
- Real Google STT/TTS in `id-ID` (accent, pronouncing "cheese cake", phone-line noise).
- Real Gemini function calling (tests use a keyword-based mock; the `take_order` error path for unknown variants / out-of-range quantities is handled in code but has never been triggered in a conversation).
- Interruptions (`interrupt`), DTMF input, or a caller hanging up mid-call.
- Behaviour when `GEMINI_API_KEY` is set but the Gemini API errors or the quota runs out.

## Hackathon

- **Event:** Twilio Voice AI Hackathon, **Track 1**
- **Submission deadline:** 26 Jan 2027, 08:00 WIB
- **Total prizes:** $30,000
- **Demo:** https://twilio.devpost.com/

## About the shop

**"Dapur Manis" is a fictional dessert shop** created for this demo. The menu (cheese cake, brownies, puding karamel, es kopi gula aren) and all prices are made up. No real orders are taken and no real money moves.

## Project layout

```
src/
  server.js   Express + WebSocket server (POST /voice, WS /relay, GET /health)
  twiml.js    Builds the <ConversationRelay> TwiML
  relay.js    Conversation Relay WebSocket protocol handler
  agent.js    Conversation state machine (LLM + tools + address capture)
  llm.js      Gemini client (gemini-2.0-flash) + deterministic mock
  tools.js    get_menu / take_order / confirm_order
  prompts.js  System prompt (Bahasa Indonesia)
  orders.js   JSON order store (data/orders.json)
test/
  agent.test.js        Unit tests (mock LLM)
  relay.test.js        Integration test (real server + mock Twilio client)
  mock-twilio-client.js  Fake Twilio WebSocket client + manual demo runner
  TEST-REPORT.md       Full verified test report (5 Dec 2026)
data/
  menu.json   The Dapur Manis menu
```

## License

MIT — see [LICENSE](LICENSE).
