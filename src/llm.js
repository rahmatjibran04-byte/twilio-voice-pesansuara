// Lapisan LLM untuk agen hotline "Dapur Manis".
//
// createLLM({ apiKey, mock }) -> { generate({ systemPrompt, history, tools }) }
//   generate mengembalikan Promise<{ text, toolCalls: [{ name, args }] }>.
//
// Dua backend, bentuk kembalian SAMA:
//   - mock: true  -> deterministik berbasis kata kunci (untuk tes, tanpa API).
//   - mock: false -> @google/generative-ai, model "gemini-2.0-flash",
//                    dengan functionDeclarations dari ketiga tool.
// Kalau !apiKey && !mock -> throw Error yang jelas.
// JANGAN tulis API key apa pun di file ini; key hanya dari parameter/env.

import { createRequire } from 'node:module';
import { TOOLS } from './tools.js';

const require = createRequire(import.meta.url);

export const MODEL_NAME = 'gemini-2.0-flash';

// ---------- Backend mock (deterministik, berbasis kata kunci) ----------

const NUMBER_WORDS = {
  satu: 1,
  dua: 2,
  tiga: 3,
  empat: 4,
  lima: 5,
  enam: 6,
  tujuh: 7,
  delapan: 8,
  sembilan: 9,
  sepuluh: 10,
  sebelas: 11,
  'dua belas': 12,
};

// id item -> kata kunci pengenal (urutan penting: yang spesifik dulu).
// "cheese cake ..." selalu dipetakan ke cheese-cake-original + varian
// (Original/Blueberry/Coklat), sesuai alur pesanan di SYSTEM_PROMPT.
// Item cheese-cake-blueberry / cheese-cake-coklat hanya kena bila
// variannya disebut tanpa kata "cheese cake".
const ITEM_KEYWORDS = [
  { id: 'cheese-cake-original', variant: 'Original', keywords: ['cheese cake', 'cheesecake', 'keju'] },
  { id: 'cheese-cake-blueberry', variant: null, keywords: ['blueberry'] },
  { id: 'cheese-cake-coklat', variant: null, keywords: ['coklat', 'cokelat'] },
  { id: 'brownies-lumer', variant: null, keywords: ['brownies'] },
  { id: 'puding-karamel', variant: null, keywords: ['puding', 'pudding', 'karamel'] },
  { id: 'es-kopi-gula-aren', variant: null, keywords: ['kopi', 'gula aren', 'es kopi'] },
];

function parseQty(text) {
  const digit = text.match(/(\d{1,2})/);
  if (digit) return parseInt(digit[1], 10);
  // Urutkan kata angka dari yang terpanjang dulu: "dua belas" harus dicek
  // SEBELUM "dua", kalau tidak "dua belas" salah terbaca sebagai 2.
  const words = Object.entries(NUMBER_WORDS).sort(
    (a, b) => b[0].length - a[0].length
  );
  for (const [word, value] of words) {
    if (text.includes(word)) return value;
  }
  return 1;
}

function detectOrderItems(text) {
  const items = [];
  for (const candidate of ITEM_KEYWORDS) {
    if (!candidate.keywords.some((kw) => text.includes(kw))) continue;
    const qty = parseQty(text);
    const item = { id: candidate.id, qty };
    if (candidate.id === 'cheese-cake-original') {
      // Varian dari kata kunci yang muncul di teks.
      if (text.includes('blueberry')) item.variant = 'Blueberry';
      else if (text.includes('coklat') || text.includes('cokelat')) item.variant = 'Coklat';
      else item.variant = 'Original';
    } else if (candidate.variant) {
      item.variant = candidate.variant;
    }
    items.push(item);
    // Satu kalimat pesanan = satu item (mock sederhana).
    break;
  }
  return items;
}

function mockGenerate({ history }) {
  const lastUser = [...(history || [])]
    .reverse()
    .find((m) => m && (m.role === 'user' || m.role === 'customer'));
  const text = String(
    (lastUser && (lastUser.text || lastUser.content)) || ''
  ).toLowerCase();

  // 1. Pesanan: "pesan" / "tambah" / nama item + angka.
  if (
    text.includes('pesan') ||
    text.includes('mau') ||
    text.includes('beli') ||
    text.includes('tambah')
  ) {
    const items = detectOrderItems(text);
    if (items.length > 0) {
      return {
        text: 'Baik, saya catat dulu pesanannya.',
        toolCalls: [{ name: 'take_order', args: { items } }],
      };
    }
  }

  // 2. Konfirmasi: "ya" / "benar" / "konfirmasi" / "setuju".
  if (
    text.includes('konfirmasi') ||
    text.includes('setuju') ||
    /(^|\s)(ya|benar|betul|oke|ok)(\s|[,.!]|$)/.test(text)
  ) {
    return {
      text: 'Baik, saya konfirmasi pesanannya.',
      toolCalls: [{ name: 'confirm_order', args: {} }],
    };
  }

  // 3. Menu: "menu" / "ada apa".
  if (text.includes('menu') || text.includes('ada apa')) {
    return {
      text: 'Sebentar, saya cek menunya.',
      toolCalls: [{ name: 'get_menu', args: {} }],
    };
  }

  // 4. Selain itu: balasan sopan minta penjelasan.
  return {
    text: 'Maaf, boleh diulang? Saya kurang jelas maksudnya.',
    toolCalls: [],
  };
}

// ---------- Backend asli (Gemini) ----------

function buildFunctionDeclarations() {
  return Object.values(TOOLS).map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  }));
}

function historyToContents(history) {
  return (history || []).map((m) => ({
    role: m.role === 'model' || m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m.text || m.content || '') }],
  }));
}

function createRealLLM({ apiKey }) {
  // createRequire supaya require CommonJS tetap bisa dipakai di ESM.
  let GoogleGenerativeAI;
  try {
    ({ GoogleGenerativeAI } = require('@google/generative-ai'));
  } catch (err) {
    throw new Error(
      'SDK @google/generative-ai belum ter-install. Jalankan `npm install @google/generative-ai` dulu.'
    );
  }
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: MODEL_NAME,
    tools: [{ functionDeclarations: buildFunctionDeclarations() }],
  });

  async function generate({ systemPrompt, history }) {
    const chat = model.startChat({
      systemInstruction: systemPrompt,
      history: historyToContents((history || []).slice(0, -1)),
    });
    const last = (history || [])[(history || []).length - 1];
    const lastText = last ? String(last.text || last.content || '') : '';
    const result = await chat.sendMessage(lastText);
    const response = result.response;
    const toolCalls = [];
    const functionCalls = response.functionCalls();
    if (functionCalls) {
      for (const call of functionCalls) {
        toolCalls.push({ name: call.name, args: call.args || {} });
      }
    }
    return { text: response.text() || '', toolCalls };
  }

  return { generate };
}

// ---------- Pabrik ----------

export function createLLM({ apiKey, mock } = {}) {
  const key = apiKey || process.env.GEMINI_API_KEY || '';
  if (mock) {
    return { generate: async (args) => mockGenerate(args) };
  }
  if (!key) {
    throw new Error(
      'GEMINI_API_KEY belum diisi. Isi lewat parameter apiKey atau environment variable GEMINI_API_KEY, atau pakai mock: true untuk tes.'
    );
  }
  return createRealLLM({ apiKey: key });
}
