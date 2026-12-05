// Penyimpanan pesanan di data/orders.json (array JSON).
// Semua fungsi menerima dataDir opsional supaya tes bisa memakai
// direktori sementara tanpa mengotori data asli.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function defaultDataDir() {
  return path.join(__dirname, '..', 'data');
}

function ordersFile(dataDir) {
  return path.join(dataDir || defaultDataDir(), 'orders.json');
}

export function loadOrders(dataDir) {
  const file = ordersFile(dataDir);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    // File belum ada (toko baru): mulai dari [] — ini normal, bukan korup.
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return quarantineCorrupt(file, `JSON tidak valid: ${err.message}`);
  }
  if (!Array.isArray(parsed)) {
    return quarantineCorrupt(file, 'isi bukan array JSON');
  }
  return parsed;
}

// File korup: JANGAN diam-diam reset. Log peringatan keras, pindahkan
// file korup ke orders.json.corrupt-<timestamp>, lalu mulai dari [].
function quarantineCorrupt(file, reason) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const corruptFile = `${file}.corrupt-${stamp}`;
  try {
    fs.renameSync(file, corruptFile);
    console.warn(
      `PERINGATAN: ${file} korup (${reason}) — file dipindahkan ke ${corruptFile}, mulai dari daftar pesanan kosong.`
    );
  } catch (moveErr) {
    console.warn(
      `PERINGATAN: ${file} korup (${reason}) — gagal memindahkan file korup (${moveErr.message}), mulai dari daftar pesanan kosong.`
    );
  }
  return [];
}

export function saveOrder(order, dataDir) {
  const dir = dataDir || defaultDataDir();
  fs.mkdirSync(dir, { recursive: true });
  const orders = loadOrders(dir);
  orders.push(order);
  fs.writeFileSync(ordersFile(dir), JSON.stringify(orders, null, 2) + '\n', 'utf8');
  return order;
}

export function nextOrderNumber(dataDir) {
  const orders = loadOrders(dataDir);
  let max = 0;
  for (const order of orders) {
    const match = /^DM-(\d+)$/.exec(order && order.orderNumber ? order.orderNumber : '');
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return `DM-${String(max + 1).padStart(4, '0')}`;
}
