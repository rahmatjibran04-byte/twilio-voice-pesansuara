// Agen percakapan PesanSuara (Worker C): wiring LLM + tools asli.
//
// - LLM: src/llm.js (mock deterministik bila tidak ada GEMINI_API_KEY,
//   Gemini asli bila key tersedia di env).
// - Tools: src/tools.js (get_menu, take_order, confirm_order).
// - System prompt: src/prompts.js.
//
// Kontrak yang dipertahankan:
// - createSession(callSid, from) -> session (bentuk TIDAK diubah)
// - handleUserText(session, text, opts?) -> Promise<{ reply, done }>
// - generateReply(session, text, opts?) -> Promise<string>, SATU fungsi
//   terpisah tempat logika balasan tinggal.
// - opts (opsional): { llm, dataDir } — injeksi untuk tes. Bila tidak
//   diisi, dipakai LLM default (mock bila tanpa key) dan direktori data
//   default (data/orders.json).
//
// Sapaan pembuka TIDAK di sini: relay.js mengirim GREETING saat `setup`
// dan menandai session.greeted = true, jadi turn pertama penelepon
// langsung diproses sebagai ucapan biasa.

import { createLLM } from './llm.js';
import { TOOLS, getMenu, takeOrder, confirmOrder, rupiah } from './tools.js';
import { SYSTEM_PROMPT } from './prompts.js';

export function createSession(callSid, from) {
  return {
    callSid: callSid ?? null,
    from: from ?? null,
    history: [],
    order: { items: [], address: null, name: null },
    greeted: false,
  };
}

// LLM default (lazy): pakai Gemini asli bila GEMINI_API_KEY ada di env,
// kalau tidak, pakai mock deterministik (tanpa API key, tanpa biaya).
let defaultLLM = null;
function getDefaultLLM() {
  if (!defaultLLM) {
    defaultLLM =
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim() !== ''
        ? createLLM({ apiKey: process.env.GEMINI_API_KEY })
        : createLLM({ mock: true });
  }
  return defaultLLM;
}

// Kata kunci penanda alamat (untuk penangkapan alamat, langkah 4).
const ADDRESS_KEYWORDS = [
  'jl',
  'jalan',
  'no.',
  'no ',
  'rt',
  'rw',
  'pekanbaru',
  'kelurahan',
  'kecamatan',
  'gang',
  'blok',
  'perumahan',
  'komplek',
];

function looksLikeAddress(text) {
  const lower = String(text ?? '').toLowerCase();
  return ADDRESS_KEYWORDS.some((kw) => lower.includes(kw));
}

// "ya"/"tidak" polos — bukan alamat, jangan ditangkap sebagai alamat.
function isBareYesNo(text) {
  return /^(ya|tidak|nggak|gak|ga|belum)[.,!]?$/i.test(
    String(text ?? '').trim()
  );
}

// Satu baris pesanan jadi kalimat yang bisa diucapkan, mis.
// "2 slice Cheese Cake, varian Blueberry".
function formatItemLine(line) {
  let name = line.name;
  // Nama kanonik "Cheese Cake Original" + varian Blueberry/Coklat dibaca
  // aneh ("...Original, varian Blueberry"), jadi buang " Original" bila
  // varian lain yang dipakai.
  if (line.variant && name.endsWith(' Original')) {
    name = name.slice(0, -' Original'.length);
  }
  const variant = line.variant ? `, varian ${line.variant}` : '';
  return `${line.qty} ${line.unit} ${name}${variant}`;
}

// Rangkuman pesanan lengkap beserta subtotal, ongkir, dan total.
function summarizeOrder(order) {
  const items = (order.items || []).map(formatItemLine).join(', ');
  return (
    `Pesanan Anda: ${items}. ` +
    `Subtotal ${rupiah(order.subtotal)}, ongkir ${rupiah(order.shipping)}, ` +
    `total ${rupiah(order.total)}`
  );
}

// Menu jadi kalimat yang bisa diucapkan: nama + harga per item,
// jam buka, dan ongkir.
function formatMenu(menu) {
  const lines = menu.items.map((item) => {
    const variants =
      item.variants && item.variants.length > 0
        ? `, varian ${item.variants.join(', ')}`
        : '';
    return `${item.name} ${rupiah(item.price)} per ${item.unit}${variants}`;
  });
  return (
    `Menu ${menu.store}: ${lines.join('. ')}. ` +
    `Buka ${menu.openHours}. Ongkir ${rupiah(menu.shippingFee)}, ` +
    `gratis bila subtotal minimal ${rupiah(menu.freeShippingMinSubtotal)}.`
  );
}

// Satu-satunya tempat logika balasan tinggal.
//
// Alur (state machine sederhana):
// 1. Panggil LLM dengan history + tools.
// 2. Eksekusi toolCalls berurutan (get_menu / take_order / confirm_order).
// 3. Susun balasan dari hasil tool, atau dari teks LLM bila tanpa tool.
// 4. Bila sedang menunggu alamat (session.awaiting === 'address') dan
//    ucapan user bukan intent lain (toolCalls kosong, atau teksnya
//    kelihatan seperti alamat), simpan sebagai order.address lalu balas
//    rangkuman lengkap + minta konfirmasi.
// 5. done=true hanya setelah confirm_order ok (dihitung handleUserText
//    dari order.status === 'confirmed').
export async function generateReply(session, text, opts = {}) {
  const llm = opts.llm || getDefaultLLM();
  const dataDir = opts.dataDir; // undefined -> direktori data default
  const userText = String(text ?? '').trim();

  const { text: llmText, toolCalls = [] } = await llm.generate({
    systemPrompt: SYSTEM_PROMPT,
    history: session.history,
    tools: TOOLS,
  });

  // 4. Penangkapan alamat — didahulukan sebelum eksekusi tool, supaya
  //    ucapan alamat tidak diproses sebagai intent lain.
  if (session.awaiting === 'address') {
    const noToolIntent = toolCalls.length === 0;
    if (
      (noToolIntent || looksLikeAddress(userText)) &&
      userText.length > 0 &&
      !isBareYesNo(userText)
    ) {
      session.order.address = userText;
      session.awaiting = null;
      return (
        `${summarizeOrder(session.order)}. ` +
        `Alamat antar: ${userText}. Apakah sudah benar?`
      );
    }
  }

  // 2. Eksekusi toolCalls berurutan.
  let menuResult = null;
  let takeResult = null;
  let confirmResult = null;
  for (const call of toolCalls) {
    if (call.name === 'get_menu') {
      menuResult = getMenu();
    } else if (call.name === 'take_order') {
      takeResult = takeOrder(session.order, call.args?.items);
    } else if (call.name === 'confirm_order') {
      confirmResult = confirmOrder(session.order, dataDir);
    }
    // Tool tak dikenal: abaikan, balasan jatuh ke teks LLM di bawah.
  }

  // 3. Susun balasan. Prioritas: konfirmasi (terminal) > pesanan > menu.
  if (confirmResult) {
    if (confirmResult.ok) {
      session.awaiting = null;
      return (
        `Pesanan Anda sudah dikonfirmasi. ` +
        `Nomor pesanan ${confirmResult.orderNumber}. ` +
        `Total ${rupiah(confirmResult.total)}. ` +
        `Terima kasih sudah memesan di Dapur Manis.`
      );
    }
    // Gagal konfirmasi (mis. alamat belum ada): pesan error-nya sudah
    // bisa diucapkan langsung.
    return confirmResult.error;
  }

  if (takeResult) {
    if (!takeResult.ok) {
      return takeResult.error;
    }
    if (!session.order.address) {
      session.awaiting = 'address';
      return (
        `${summarizeOrder(session.order)}. ` +
        `Boleh sebutkan alamat antarnya?`
      );
    }
    return `${summarizeOrder(session.order)}. Apakah sudah benar?`;
  }

  if (menuResult) {
    return formatMenu(menuResult);
  }

  // Tidak ada toolCall: pakai teks LLM apa adanya.
  return llmText || 'Maaf, boleh diulang? Saya kurang jelas maksudnya.';
}

export async function handleUserText(session, text, opts = {}) {
  const userText = String(text ?? '').trim();
  session.history.push({ role: 'user', content: userText });
  const reply = await generateReply(session, userText, opts);
  session.history.push({ role: 'assistant', content: reply });
  // done hanya setelah confirm_order ok (tools.js menandai
  // order.status = 'confirmed' + orderNumber saat menyimpan).
  const done =
    session.order?.status === 'confirmed' &&
    typeof session.order?.orderNumber === 'string' &&
    session.order.orderNumber.length > 0;
  return { reply, done };
}
