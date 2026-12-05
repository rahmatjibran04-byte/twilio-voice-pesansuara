// Test integrasi end-to-end: server sungguhan + klien mock Twilio.
// Menjalankan alur demo lengkap lewat WebSocket /relay TANPA akun Twilio,
// lalu memeriksa pesanan yang tersimpan di data/orders.json.
//
// PENTING: agen memakai LLM mock di sini. GEMINI_API_KEY dihapus dari env
// proses test (LLM default dibuat lazy saat panggilan pertama, jadi
// penghapusan ini masih keburu) supaya test deterministik dan tidak
// memanggil API berbayar bila key kebetulan ter-set di shell.
delete process.env.GEMINI_API_KEY;
delete process.env.PUBLIC_WSS_URL;

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { server } from '../src/server.js';
import { runDemoFlow } from './mock-twilio-client.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ORDERS_FILE = path.join(__dirname, '..', 'data', 'orders.json');

// Lock file (di /tmp, bukan di repo) supaya dua proses test relay yang
// berjalan bersamaan — mis. `node --test` tanpa argumen menjalankan
// relay.test.js langsung DAN lewat test/index.js — tidak berebut
// data/orders.json. Lock berisi PID pemilik; lock milik proses mati
// diambil alih.
const LOCK_FILE = path.join(os.tmpdir(), 'pesansuara-relay-test.lock');

async function acquireLock(retries = 100, delayMs = 100) {
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const fd = fs.openSync(LOCK_FILE, 'wx');
      fs.writeFileSync(fd, String(process.pid));
      fs.closeSync(fd);
      return () => {
        try {
          fs.unlinkSync(LOCK_FILE);
        } catch {
          // sudah dihapus orang lain, abaikan
        }
      };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        const pid = Number(fs.readFileSync(LOCK_FILE, 'utf8'));
        let alive = false;
        try {
          process.kill(pid, 0);
          alive = true;
        } catch {
          alive = false;
        }
        if (!alive && pid > 0) fs.unlinkSync(LOCK_FILE);
      } catch {
        // abaikan, coba lagi
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw new Error(`tidak bisa mengunci ${LOCK_FILE} setelah ${retries} percobaan`);
}

function readOrders() {
  if (!fs.existsSync(ORDERS_FILE)) return null;
  return JSON.parse(fs.readFileSync(ORDERS_FILE, 'utf8'));
}

test('e2e: simulasi panggilan demo lewat WS /relay', async () => {
  const releaseLock = await acquireLock();
  // Snapshot orders.json asli (bila ada), lalu mulai dari toko kosong
  // supaya nomor pesanan deterministik DM-0001. Dipulihkan di finally.
  const backup = readOrders();
  let listening = false;
  try {
    if (fs.existsSync(ORDERS_FILE)) fs.unlinkSync(ORDERS_FILE);

    await new Promise((resolve) => server.listen(0, resolve));
    listening = true;
    const port = server.address().port;

    // /health tetap hidup.
    const health = await fetch(`http://localhost:${port}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });

    // /voice: TwiML valid, TANPA welcomeGreeting (perbaikan Worker C).
    const voice = await fetch(`http://localhost:${port}/voice`, {
      method: 'POST',
    });
    assert.equal(voice.status, 200);
    const twiml = await voice.text();
    assert.match(twiml, /<ConversationRelay/);
    assert.match(twiml, /wss:\/\//);
    assert.doesNotMatch(twiml, /welcomeGreeting/);

    // Alur demo lewat WebSocket (assert substring ada di runDemoFlow).
    const result = await runDemoFlow({ port });
    assert.match(result.greeting, /Dapur Manis/);
    assert.equal(result.replies.length, 3);
    assert.match(result.replies[0], /Rp60\.000/);
    assert.match(result.replies[0], /alamat/i);
    assert.match(result.replies[1], /Jl\. Sudirman No\. 12 Pekanbaru/);
    assert.match(result.replies[1], /benar/i);
    assert.match(result.replies[2], /DM-0001/);
    assert.match(result.replies[2], /Rp60\.000/);
    assert.equal(result.ended, true, 'server harus mengirim pesan end setelah konfirmasi');

    // Pesanan tersimpan di data/orders.json.
    const orders = readOrders();
    assert.ok(Array.isArray(orders), 'orders.json harus berisi array');
    assert.equal(orders.length, 1);
    const order = orders[0];
    assert.equal(order.orderNumber, 'DM-0001');
    assert.equal(order.status, 'confirmed');
    assert.equal(order.items.length, 1);
    assert.equal(order.items[0].id, 'cheese-cake-original');
    assert.equal(order.items[0].variant, 'Blueberry');
    assert.equal(order.items[0].qty, 2);
    assert.equal(order.subtotal, 50000);
    assert.equal(order.shipping, 10000);
    assert.equal(order.total, 60000);
    assert.equal(order.address, 'Jl. Sudirman No. 12 Pekanbaru');
  } finally {
    if (backup === null) {
      if (fs.existsSync(ORDERS_FILE)) fs.unlinkSync(ORDERS_FILE);
    } else {
      fs.writeFileSync(ORDERS_FILE, JSON.stringify(backup, null, 2) + '\n', 'utf8');
    }
    if (listening) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
    releaseLock();
  }
});

// C5 — POST /voice dengan header Host kosong dan PUBLIC_WSS_URL tidak
// di-set: JANGAN kembalikan "wss://undefined/relay", tapi 500 + pesan jelas.
// (Header Host yang hilang total sudah ditolak Node dengan 400 sebelum
// sampai ke Express; yang dites di sini nilai Host yang kosong.)
test('POST /voice header Host kosong: 500, tanpa wss://undefined', async () => {
  const releaseLock = await acquireLock();
  let listening = false;
  try {
    await new Promise((resolve) => server.listen(0, resolve));
    listening = true;
    const port = server.address().port;

    const raw = await new Promise((resolve, reject) => {
      const socket = net.connect(port, '127.0.0.1', () => {
        socket.write(
          'POST /voice HTTP/1.1\r\n' +
            'Host:\r\n' +
            'Content-Type: application/x-www-form-urlencoded\r\n' +
            'Content-Length: 0\r\n' +
            'Connection: close\r\n\r\n'
        );
      });
      let buf = '';
      socket.on('data', (d) => (buf += d.toString()));
      socket.on('end', () => resolve(buf));
      socket.on('error', reject);
    });

    assert.match(raw, /HTTP\/1\.1 500/);
    assert.match(raw, /header Host kosong dan PUBLIC_WSS_URL tidak di-set/);
    assert.doesNotMatch(raw, /wss:\/\/undefined/);
  } finally {
    if (listening) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
    releaseLock();
  }
});
