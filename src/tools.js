// Tools agen hotline "Dapur Manis".
// Diekspor sebagai:
//   - TOOLS: deskripsi ketiga tool (nama snake_case + JSON schema) untuk
//     functionDeclarations Gemini di src/llm.js.
//   - getMenu(), takeOrder(), confirmOrder(): implementasi tool-nya.
//
// Semua pesan error dibuat agar bisa langsung diucapkan ke pelanggan.
//
// BENTUK MENU: getMenu() selalu mengembalikan bentuk kanonik:
//   { store, openHours, shippingFee, freeShippingMinSubtotal, items[] }
// File data/menu.json (Worker A) memakai bentuk berbeda
// (delivery.fee, delivery.freeAboveSubtotal, hours.open/close) —
// normalizeMenu() menyamakan keduanya, jadi isi (harga, item, jam,
// ongkir) tetap sama apa pun sumbernya.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextOrderNumber, saveOrder } from './orders.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MENU_PATH = path.join(__dirname, '..', 'data', 'menu.json');

// Menu bawaan — ISINYA SAMA dengan menu di data/menu.json
// (jam buka 09:00–21:00 WIB; ongkir 10000, gratis bila subtotal >= 100000;
// 6 item di bawah). Dipakai kalau file menu belum ada.
export const FALLBACK_MENU = {
  store: 'Dapur Manis',
  openHours: '09:00–21:00 WIB',
  shippingFee: 10000,
  freeShippingMinSubtotal: 100000,
  items: [
    {
      id: 'cheese-cake-original',
      name: 'Cheese Cake',
      price: 25000,
      unit: 'slice',
      variants: ['Original', 'Blueberry', 'Coklat'],
    },
    {
      id: 'cheese-cake-blueberry',
      name: 'Cheese Cake Blueberry',
      price: 25000,
      unit: 'slice',
      variants: null,
    },
    {
      id: 'cheese-cake-coklat',
      name: 'Cheese Cake Coklat',
      price: 25000,
      unit: 'slice',
      variants: null,
    },
    {
      id: 'brownies-lumer',
      name: 'Brownies Lumer',
      price: 20000,
      unit: 'potong',
      variants: null,
    },
    {
      id: 'puding-karamel',
      name: 'Puding Karamel',
      price: 15000,
      unit: 'cup',
      variants: null,
    },
    {
      id: 'es-kopi-gula-aren',
      name: 'Es Kopi Gula Aren',
      price: 18000,
      unit: 'gelas',
      variants: null,
    },
  ],
};

export const TOOLS = {
  getMenu: {
    name: 'get_menu',
    description:
      'Mengambil daftar menu Dapur Manis: nama item, harga per satuan, varian yang tersedia, jam buka, dan ongkir. Panggil ini setiap kali pelanggan bertanya soal menu atau harga, sebelum menjawab.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  takeOrder: {
    name: 'take_order',
    description:
      'Mencatat item pesanan pelanggan dan menghitung subtotal, ongkir, dan total. Ongkir 10.000 rupiah, gratis bila subtotal minimal 100.000 rupiah. Panggil setelah alamat dan semua item jelas, sebelum meminta konfirmasi.',
    parameters: {
      type: 'OBJECT',
      properties: {
        items: {
          type: 'ARRAY',
          description: 'Daftar item yang dipesan pelanggan.',
          items: {
            type: 'OBJECT',
            properties: {
              id: {
                type: 'STRING',
                description:
                  'ID item dari menu, contoh: cheese-cake-original, brownies-lumer.',
              },
              variant: {
                type: 'STRING',
                description:
                  'Varian, wajib diisi untuk cheese-cake-original: Original, Blueberry, atau Coklat. Kosongkan untuk item lain.',
              },
              qty: {
                type: 'INTEGER',
                description: 'Jumlah yang dipesan, bilangan bulat 1 sampai 20.',
              },
            },
            required: ['id', 'qty'],
          },
        },
      },
      required: ['items'],
    },
  },
  confirmOrder: {
    name: 'confirm_order',
    description:
      'Mengonfirmasi pesanan: memberi nomor pesanan dan menyimpannya. HANYA dipanggil setelah pelanggan menyetujui rangkuman pesanan lengkap beserta totalnya, dan alamat antar sudah terisi.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
};

// Salinan dalam (deep copy) supaya pemanggil tidak mengubah menu bawaan.
function cloneMenu(menu) {
  return JSON.parse(JSON.stringify(menu));
}

// Samakan bentuk file menu Worker A dengan bentuk kanonik.
// Menerima kedua bentuk; kalau sudah kanonik, dikembalikan apa adanya.
function normalizeMenu(menu) {
  if (!menu || typeof menu !== 'object' || !Array.isArray(menu.items)) {
    return cloneMenu(FALLBACK_MENU);
  }
  const openHours =
    menu.openHours ||
    (menu.hours
      ? `${menu.hours.open}–${menu.hours.close} WIB`
      : FALLBACK_MENU.openHours);
  const shippingFee =
    menu.shippingFee ?? menu.delivery?.fee ?? FALLBACK_MENU.shippingFee;
  const freeShippingMinSubtotal =
    menu.freeShippingMinSubtotal ??
    menu.delivery?.freeAboveSubtotal ??
    FALLBACK_MENU.freeShippingMinSubtotal;
  return {
    store: menu.store || FALLBACK_MENU.store,
    openHours,
    shippingFee,
    freeShippingMinSubtotal,
    items: menu.items.map((item) => ({
      id: item.id,
      name: item.name,
      price: item.price,
      unit: item.unit,
      variants: item.variants ?? null,
    })),
  };
}

export function getMenu() {
  try {
    const raw = fs.readFileSync(MENU_PATH, 'utf8');
    return normalizeMenu(JSON.parse(raw));
  } catch (_err) {
    return cloneMenu(FALLBACK_MENU);
  }
}

function findItem(menu, id) {
  return menu.items.find((item) => item.id === id);
}

export function rupiah(n) {
  return `Rp${n.toLocaleString('id-ID')}`;
}

// Validasi satu baris pesanan. Mengembalikan { ok, line } atau { ok:false, error }.
function validateLine(menu, line, index) {
  const label = `Item ke-${index + 1}`;
  if (!line || typeof line !== 'object') {
    return { ok: false, error: `${label} tidak jelas. Boleh diulang?` };
  }
  const item = findItem(menu, line.id);
  if (!item) {
    return {
      ok: false,
      error: `Maaf, item "${line.id}" tidak ada di menu kami. Boleh pilih menu lain?`,
    };
  }

  // Varian: wajib & harus cocok untuk item yang punya varian.
  if (item.variants && item.variants.length > 0) {
    if (!line.variant) {
      return {
        ok: false,
        error: `Untuk ${item.name}, variannya apa? Ada ${item.variants.join(', ')}.`,
      };
    }
    const match = item.variants.find(
      (v) => v.toLowerCase() === String(line.variant).toLowerCase()
    );
    if (!match) {
      return {
        ok: false,
        error: `Maaf, varian ${line.variant} tidak ada untuk ${item.name}. Yang ada: ${item.variants.join(', ')}.`,
      };
    }
    line = { ...line, variant: match };
  } else if (line.variant) {
    return {
      ok: false,
      error: `Maaf, ${item.name} tidak punya varian.`,
    };
  }

  // Qty: bilangan bulat 1–20.
  const qty = Number(line.qty);
  if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
    return {
      ok: false,
      error: `Jumlah untuk ${item.name} harus 1 sampai 20. Berapa jumlahnya?`,
    };
  }

  return {
    ok: true,
    line: {
      id: item.id,
      name: item.name,
      variant: line.variant || null,
      qty,
      price: item.price,
      unit: item.unit,
      lineTotal: item.price * qty,
    },
  };
}

// order: objek pesanan yang dipertahankan selama panggilan berlangsung.
// items: array [{ id, variant?, qty }].
export function takeOrder(order, items) {
  if (!order || typeof order !== 'object') {
    return { ok: false, error: 'Pesanan belum dimulai. Boleh diulang dari awal?' };
  }
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: 'Belum ada item yang dipesan. Mau pesan apa?' };
  }

  const menu = getMenu();
  const lines = [];
  for (let i = 0; i < items.length; i++) {
    const result = validateLine(menu, items[i], i);
    if (!result.ok) return { ok: false, error: result.error };
    lines.push(result.line);
  }

  // GABUNGKAN ke pesanan yang sudah ada — JANGAN replace order.items.
  // Baris dengan id+varian yang sama: qty ditambah; id+varian berbeda:
  // baris baru. Lalu hitung ulang subtotal/ongkir/total dari gabungan.
  const existing = Array.isArray(order.items) ? order.items : [];
  for (const line of lines) {
    const same = existing.find(
      (e) => e.id === line.id && (e.variant ?? null) === (line.variant ?? null)
    );
    if (same) {
      same.qty += line.qty;
      same.lineTotal = same.price * same.qty;
    } else {
      existing.push(line);
    }
  }

  const subtotal = existing.reduce((sum, line) => sum + line.lineTotal, 0);
  const shipping =
    subtotal >= menu.freeShippingMinSubtotal ? 0 : menu.shippingFee;
  const total = subtotal + shipping;

  order.items = existing;
  order.subtotal = subtotal;
  order.shipping = shipping;
  order.total = total;

  return { ok: true, order, subtotal, shipping, total };
}

// order: objek pesanan yang sudah diisi takeOrder() + order.address.
// dataDir opsional: direktori penyimpanan orders.json (untuk tes).
export function confirmOrder(order, dataDir) {
  if (!order || typeof order !== 'object') {
    return { ok: false, error: 'Pesanan belum dimulai. Boleh diulang dari awal?' };
  }
  if (!Array.isArray(order.items) || order.items.length === 0) {
    return { ok: false, error: 'Pesanannya masih kosong. Mau pesan apa dulu?' };
  }
  if (!order.address || String(order.address).trim() === '') {
    return {
      ok: false,
      error: 'Alamat antarnya belum ada. Boleh sebutkan alamat lengkapnya?',
    };
  }
  if (!order.total || typeof order.total !== 'number') {
    return {
      ok: false,
      error: 'Totalnya belum dihitung. Sebentar, saya hitung dulu.',
    };
  }

  const orderNumber = nextOrderNumber(dataDir);
  order.orderNumber = orderNumber;
  order.status = 'confirmed';
  order.createdAt = new Date().toISOString();
  saveOrder(order, dataDir);

  return { ok: true, orderNumber, order, total: order.total };
}
