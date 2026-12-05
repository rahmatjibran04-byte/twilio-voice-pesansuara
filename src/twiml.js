// Build TwiML <Response><Connect><ConversationRelay .../></Connect></Response>
// untuk endpoint POST /voice.
//
// Atribut diverifikasi dari dokumentasi resmi Twilio (dibaca 5 Des 2026):
//   https://www.twilio.com/docs/voice/twiml/connect/conversationrelay
// - url: wajib, harus diawali wss://
// - language: bahasa STT + TTS (setara ttsLanguage + transcriptionLanguage)
// - ttsProvider: pilihan resmi "Google" | "Amazon" | "ElevenLabs"
// - transcriptionProvider: pilihan resmi "Google" | "Deepgram"
// - speechModel: default Google = "telephony"; default Deepgram = "nova-3-general"
// - voice: OPSIONAL dan SENGAJA TIDAK diisi di sini. Default Google yang
//   didokumentasikan ("en-US-Chirp3-HD-Aoede") khusus en-US, dan nama voice
//   Chirp3 untuk id-ID tidak terverifikasi di halaman referensi — menebaknya
//   berisiko error 64106 (unsupported language/voice). Tanpa atribut voice,
//   Twilio memakai voice default untuk bahasa id-ID sesuai tabel
//   "Default voice settings" di dokumen yang sama.
// - welcomeGreeting: SENGAJA TIDAK DIPAKAI (dihapus Worker C, 5 Des 2026).
//   Atribut ini + sapaan WebSocket dari agen saat `setup` membuat penelepon
//   mendengar sapaan dua kali. Satu-satunya sapaan sekarang berasal dari
//   agen via WebSocket (GREETING di src/relay.js), supaya satu sumber
//   kebenaran.

export const LANGUAGE = 'id-ID';

// Hints STT: nama menu + nama toko, supaya transkripsi item pesanan akurat.
// Atribut "hints" resmi: daftar kata/frasa dipisah koma.
export const HINTS =
  'cheese cake, brownies lumer, puding karamel, es kopi gula aren, Dapur Manis';

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildTwiml(wssUrl) {
  if (!wssUrl || !String(wssUrl).startsWith('wss://')) {
    throw new Error('buildTwiml membutuhkan wssUrl yang diawali wss://');
  }
  const attrs = [
    `url="${escapeAttr(wssUrl)}"`,
    `language="${LANGUAGE}"`,
    'ttsProvider="Google"',
    'transcriptionProvider="Google"',
    'speechModel="telephony"',
    `hints="${escapeAttr(HINTS)}"`,
  ].join(' ');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<Response><Connect><ConversationRelay ${attrs} /></Connect></Response>`
  );
}
