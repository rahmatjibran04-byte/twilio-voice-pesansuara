# ARCHITECTURE — PesanSuara

## Call flow

```
Caller dials the Twilio number
  │
  ▼
Twilio ── HTTP POST ──▶ POST /voice  (src/server.js)
                        └─ responds with TwiML:
                           <Response><Connect>
                             <ConversationRelay url="wss://<host>/relay"
                               language="id-ID"
                               ttsProvider="Google"
                               transcriptionProvider="Google"
                               speechModel="telephony"
                               hints="cheese cake, brownies lumer, ..." />
                           </Connect></Response>
  │
  ▼
Twilio ── WebSocket ──▶ wss /relay  (src/server.js → src/relay.js)
                        Twilio opens the socket and drives the whole
                        conversation from here on.
  │
  ▼
src/agent.js  ── LLM ──▶ Gemini gemini-2.0-flash (or deterministic mock)
              └─ tools ─▶ get_menu / take_order / confirm_order (src/tools.js)
              └─ store ─▶ data/orders.json (src/orders.js)
```

Endpoints (all in `src/server.js`):

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Returns `{"ok":true}`. Used by tests and uptime checks. |
| `POST /voice` | Twilio voice webhook. Returns the `<ConversationRelay>` TwiML. The `wss://` URL comes from `PUBLIC_WSS_URL`, or is derived from the request Host (`wss://<host>/relay`) when the env var is unset. |
| `WS /relay` | Conversation Relay socket. Only this path is upgraded; any other upgrade path gets HTTP 404. |

## Agent state machine

`src/agent.js` — one session per call (`createSession(callSid, from)`):

```js
session = {
  callSid, from,
  history: [],                       // [{ role: 'user'|'assistant', content }]
  order: { items: [], address: null, name: null },
  awaiting: null | 'address',        // set after take_order succeeds without address
}
```

Turn flow (`handleUserText` → `generateReply`):

1. **LLM call.** The LLM gets the system prompt (`src/prompts.js`), the conversation history, and the three tool definitions. It returns either plain text or `toolCalls`.
2. **Address capture (first).** If `session.awaiting === 'address'` and the utterance is not a bare yes/no and looks like an address (or carries no other tool intent), it is stored as `order.address`, `awaiting` is cleared, and the agent replies with a full order summary + "Apakah sudah benar?".
3. **Tool execution, in order.** `get_menu` → read `data/menu.json`; `take_order` → validate items/quantities (1–20) and price them; `confirm_order` → persist to `data/orders.json` and assign the next order number (`DM-0001`, `DM-0002`, …).
4. **Reply composition.** Priority: confirmation (terminal) > order summary > menu > raw LLM text > fallback "Maaf, boleh diulang?".
5. **Done.** `done=true` only after `confirm_order` succeeds (`order.status === 'confirmed'` + an order number exists). `src/relay.js` then sends the `end` message to Twilio.

The greeting is **not** part of the agent: `src/relay.js` sends `GREETING` ("Halo, selamat datang di Dapur Manis. Silakan sebut pesanan Anda.") as a `text` message when `setup` arrives, and the first user turn is then processed directly. There is no `greeted` flag in the session — it was removed (see `test/TEST-REPORT.md`, fix C4). The TwiML deliberately omits `welcomeGreeting` — having both would greet the caller twice (fixed 5 Dec 2026, see `test/TEST-REPORT.md`).

## Conversation Relay WebSocket messages

Protocol reference (read 5 Dec 2026, followed as-is):

- Incoming/outgoing messages: https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
- TwiML `<ConversationRelay>` reference: https://www.twilio.com/docs/voice/twiml/connect/conversationrelay

**Incoming from Twilio** (handled in `src/relay.js` → `handleRelayMessage`):

| Type | Shape | Handling |
| --- | --- | --- |
| `setup` | `{ type, sessionId, callSid, from, to, … }` — sent once when the socket opens | Create session, send greeting text |
| `prompt` | `{ type, voicePrompt, lang, last }` — caller transcript; `last=true` means they finished speaking | Partial prompts (`last=false`) are ignored; final prompts go to the agent, reply sent back as one `text` token (`last=true`), then `end` if done |
| `interrupt` | `{ type, utteranceUntilInterrupt, durationUntilInterruptMs }` | Flag recorded only — replies are single tokens today, so there is no stream to stop; streaming replies are a future change |
| `dtmf` | `{ type, digit }` | Logged only, no action |
| `error` | `{ type, description }` | Logged |
| `info` | `{ type, name, value }` | Logged |

**Outgoing to Twilio:**

| Type | Shape | Purpose |
| --- | --- | --- |
| `text` | `{ type:"text", token, last }` | Agent reply, converted to speech by Twilio TTS. Today one token per reply (`last=true`); a future streaming version would send `last:false` tokens then a final `last:true` |
| `end` | `{ type:"end", handoffData? }` | Ends the session after a confirmed order |

## Tools (function calling)

Defined in `src/tools.js`, declared to the LLM in Gemini function-calling format:

| Tool | What it does |
| --- | --- |
| `get_menu` | Returns the full menu from `data/menu.json` (items, prices, variants, opening hours 09:00–21:00 Asia/Jakarta, delivery fee Rp10.000, gratis ongkir bila subtotal ≥ Rp100.000) |
| `take_order` | Validates and prices `{ items: [{ id\|name, variant?, qty 1–20 }] }`; computes subtotal, shipping, total |
| `confirm_order` | Requires items + address; persists the order to `data/orders.json` with the next `DM-####` number and `status: "confirmed"` |

## LLM layer

`src/llm.js` — `createLLM({ mock })` / `createLLM({ apiKey })`:

- **Real:** `@google/generative-ai`, model `gemini-2.0-flash`, function calling via `startChat` with the tool declarations.
- **Mock:** deterministic, keyword-based, no network, no key, no cost. Used by every test (`npm test`) and whenever `GEMINI_API_KEY` is unset. The mock never triggers the `take_order` error path (unknown item → polite fallback text instead); that path is handled in code but untested end-to-end — see "What is NOT tested yet" in the README.

## Order storage

`src/orders.js` + `data/orders.json` (JSON array, created on first order). One order:

```json
{
  "items": [{ "id": "cheese-cake-original", "name": "Cheese Cake Original",
              "variant": "Blueberry", "qty": 2, "price": 25000,
              "unit": "slice", "lineTotal": 50000 }],
  "address": "Jl. Sudirman No. 12 Pekanbaru",
  "name": null,
  "subtotal": 50000, "shipping": 10000, "total": 60000,
  "orderNumber": "DM-0001", "status": "confirmed",
  "createdAt": "2026-12-05T16:41:21.638Z"
}
```

`data/orders.json` is git-ignored — it holds customer data (addresses) and test runs must not ship it. The menu (`data/menu.json`) is committed; it is public demo data.
