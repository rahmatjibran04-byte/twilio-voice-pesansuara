// Handler WebSocket protokol Twilio Conversation Relay.
//
// Sumber protokol (dibaca 5 Des 2026, diikuti apa adanya):
// - Pesan masuk/keluar:
//   https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
// - Referensi TwiML <ConversationRelay>:
//   https://www.twilio.com/docs/voice/twiml/connect/conversationrelay
//
// Pesan MASUK dari Twilio (JSON):
// - setup:    { type, sessionId, callSid, from, to, ... } — dikirim sekali
//              saat koneksi WebSocket terbentuk.
// - prompt:   { type, voicePrompt, lang, last } — transkrip ucapan penelepon;
//              last=true berarti penelepon selesai bicara.
// - interrupt:{ type, utteranceUntilInterrupt, durationUntilInterruptMs }
// - dtmf:     { type, digit }
// - error:    { type, description }
// - info:     { type, name, value } — mis. configUpdated (bila events disubscribe)
// Pesan KELUAR ke Twilio (JSON):
// - text:     { type:"text", token, last } — diubah Twilio jadi suara (TTS)
// - play:     { type:"play", source, loop, preemptible, interruptible }
// - language: { type:"language", ttsLanguage, transcriptionLanguage, ... }
// - end:      { type:"end", handoffData? } — akhiri sesi
import { createSession, handleUserText } from './agent.js';

export const GREETING =
  'Halo, selamat datang di Dapur Manis. Silakan sebut pesanan Anda.';

function log(callSid, ...args) {
  console.log(`[${callSid ?? 'unknown'}]`, ...args);
}

function send(ws, message) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(message));
    return true;
  }
  return false;
}

// Kirim satu balasan teks lengkap sebagai satu token (last:true).
// Worker C/LLM streaming nanti bisa memanggil send() per token dengan
// last:false, lalu satu pesan terakhir last:true.
export function sendText(ws, token, last = true) {
  return send(ws, { type: 'text', token, last });
}

export function endSession(ws, handoffData) {
  const message = { type: 'end' };
  if (handoffData !== undefined) message.handoffData = handoffData;
  return send(ws, message);
}

// State per koneksi: { session, interrupted }.
export function createRelayState() {
  return { session: null, interrupted: false };
}

export async function handleRelayMessage(ws, state, message) {
  const callSid = state.session?.callSid ?? message.callSid ?? null;
  switch (message.type) {
    case 'setup': {
      state.session = createSession(message.callSid, message.from);
      log(message.callSid, 'setup', `from=${message.from} to=${message.to}`);
      // Sapaan pembuka via WebSocket (per spek Tim 33). TwiML SENGAJA
      // tanpa welcomeGreeting, supaya sapaan hanya sekali dari agen.
      // Tandai greeted agar turn pertama penelepon tidak mengulang sapaan.
      state.session.greeted = true;
      sendText(ws, GREETING, true);
      break;
    }
    case 'prompt': {
      if (!state.session) {
        state.session = createSession(callSid, null);
      }
      if (!message.last) {
        log(callSid, 'prompt (partial, diabaikan)', message.voicePrompt ?? '');
        break;
      }
      const text = message.voicePrompt ?? '';
      log(callSid, 'caller:', text);
      state.interrupted = false;
      const { reply, done } = await handleUserText(state.session, text);
      log(callSid, 'agent:', reply);
      sendText(ws, reply, true);
      if (done) {
        endSession(ws);
      }
      break;
    }
    case 'interrupt': {
      // Penelepon memotong TTS. Placeholder hanya mengirim satu token per
      // balasan, jadi tidak ada streaming yang perlu dihentikan di sini —
      // flag ini dicatat untuk Worker C saat balasan jadi streaming.
      state.interrupted = true;
      log(
        callSid,
        'interrupt',
        `utteranceUntilInterrupt=${message.utteranceUntilInterrupt ?? ''}`,
      );
      break;
    }
    case 'dtmf': {
      log(callSid, 'dtmf', message.digit ?? '');
      break;
    }
    case 'error': {
      log(callSid, 'error', message.description ?? JSON.stringify(message));
      break;
    }
    case 'info': {
      log(callSid, 'info', message.name ?? '', JSON.stringify(message.value ?? {}));
      break;
    }
    default: {
      log(callSid, 'pesan tidak dikenal', message.type ?? '(tanpa type)');
      break;
    }
  }
}

export function handleRelayConnection(ws) {
  const state = createRelayState();
  ws.on('message', async (data) => {
    let message;
    try {
      message = JSON.parse(data.toString());
    } catch (err) {
      console.log('[unknown] pesan bukan JSON, diabaikan:', err.message);
      return;
    }
    try {
      await handleRelayMessage(ws, state, message);
    } catch (err) {
      console.error(`[${state.session?.callSid ?? 'unknown'}] relay error:`, err);
    }
  });
  ws.on('close', () => {
    log(state.session?.callSid, 'websocket ditutup');
  });
  ws.on('error', (err) => {
    log(state.session?.callSid, 'websocket error:', err.message);
  });
}
