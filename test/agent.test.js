// Unit test agen (src/agent.js) dengan LLM mock — tanpa server, tanpa Twilio.
// Setiap test memakai direktori data sementara sendiri, jadi tidak pernah
// menulis ke data/orders.json asli.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSession, handleUserText } from '../src/agent.js';
import { createLLM } from '../src/llm.js';
import { loadOrders } from '../src/orders.js';

const mockLLM = createLLM({ mock: true });

function tmpDataDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pesansuara-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function readOrders(dataDir) {
  const file = path.join(dataDir, 'orders.json');
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

test('alur demo lengkap: pesan -> alamat -> konfirmasi', async (t) => {
  const dataDir = tmpDataDir(t);
  const session = createSession('CAtest-unit', '+6281234567890');
  const opts = { llm: mockLLM, dataDir };

  // 1. Pesan 2 slice cheese cake blueberry.
  const r1 = await handleUserText(
    session,
    'Saya mau pesan 2 slice cheese cake blueberry',
    opts
  );
  assert.equal(r1.done, false);
  assert.match(r1.reply, /Rp60\.000/);
  assert.match(r1.reply, /alamat/i);
  assert.equal(session.awaiting, 'address');
  assert.equal(session.order.subtotal, 50000);
  assert.equal(session.order.shipping, 10000);
  assert.equal(session.order.total, 60000);

  // 2. Sebut alamat.
  const r2 = await handleUserText(
    session,
    'Jl. Sudirman No. 12 Pekanbaru',
    opts
  );
  assert.equal(r2.done, false);
  assert.match(r2.reply, /Jl\. Sudirman No\. 12 Pekanbaru/);
  assert.match(r2.reply, /benar/i);
  assert.equal(session.order.address, 'Jl. Sudirman No. 12 Pekanbaru');
  assert.equal(session.awaiting, null);

  // 3. Konfirmasi.
  const r3 = await handleUserText(session, 'Ya, benar', opts);
  assert.equal(r3.done, true);
  assert.match(r3.reply, /DM-0001/);
  assert.match(r3.reply, /Rp60\.000/);

  // Pesanan tersimpan di orders.json direktori sementara.
  const orders = readOrders(dataDir);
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
});

test('tanya menu: balasan berisi nama menu + harga', async (t) => {
  const dataDir = tmpDataDir(t);
  const session = createSession('CAtest-menu', '+6281234567890');
  const { reply, done } = await handleUserText(
    session,
    'Ada menu apa saja?',
    { llm: mockLLM, dataDir }
  );
  assert.equal(done, false);
  assert.match(reply, /Cheese Cake/);
  assert.match(reply, /Rp25\.000/);
  assert.match(reply, /Brownies Lumer/);
  assert.match(reply, /09:00/);
});

test('pesan item yang tidak ada: balasan sopan, tanpa crash', async (t) => {
  const dataDir = tmpDataDir(t);
  const session = createSession('CAtest-unknown', '+6281234567890');
  const { reply, done } = await handleUserText(
    session,
    'Saya mau pesan 2 slice pizza',
    { llm: mockLLM, dataDir }
  );
  assert.equal(done, false);
  assert.equal(typeof reply, 'string');
  assert.ok(reply.length > 0);
  assert.match(reply, /Maaf/i);
  assert.deepEqual(session.order.items, []);
  assert.equal(readOrders(dataDir).length, 0);
});

test('konfirmasi tanpa alamat: tidak selesai (done=false)', async (t) => {
  const dataDir = tmpDataDir(t);
  const session = createSession('CAtest-noaddr', '+6281234567890');
  const opts = { llm: mockLLM, dataDir };

  const r1 = await handleUserText(
    session,
    'Saya mau pesan 2 slice cheese cake blueberry',
    opts
  );
  assert.equal(r1.done, false);
  assert.equal(session.awaiting, 'address');

  // "Ya, benar" tanpa alamat: confirm_order gagal, done tetap false.
  const r2 = await handleUserText(session, 'Ya, benar', opts);
  assert.equal(r2.done, false);
  assert.match(r2.reply, /Alamat/i);
  assert.equal(session.order.address, null);
  assert.equal(readOrders(dataDir).length, 0);
});

// ---------- Tes perbaikan QA (Worker E) ----------

// (a) C1 — LLM throw (API error/kuota/network) -> balasan fallback sopan,
// done=false, panggilan tetap bisa lanjut (tidak diam, tidak end).
test('(a) LLM gagal: balasan fallback sopan, done=false, sesi tetap jalan', async (t) => {
  const dataDir = tmpDataDir(t);
  const session = createSession('CAtest-llmfail', '+6281234567890');
  const throwingLLM = {
    generate: async () => {
      throw new Error('API kuota habis');
    },
  };

  const r1 = await handleUserText(
    session,
    'Saya mau pesan 2 slice cheese cake blueberry',
    { llm: throwingLLM, dataDir }
  );
  assert.equal(r1.done, false);
  assert.equal(
    r1.reply,
    'Maaf, ada gangguan sebentar. Boleh diulang pesanannya?'
  );
  assert.deepEqual(session.order.items, []);
  assert.equal(readOrders(dataDir).length, 0);

  // Turn berikutnya dengan LLM normal tetap jalan — sesi tidak rusak.
  const r2 = await handleUserText(
    session,
    'Saya mau pesan 2 slice cheese cake blueberry',
    { llm: mockLLM, dataDir }
  );
  assert.equal(r2.done, false);
  assert.match(r2.reply, /Rp60\.000/);
});

// (b) C2 — take_order MENGGABUNGKAN item, bukan menimpa: cheese cake lalu
// "tambah 1 brownies" -> kedua item ada, total 50000+20000+10000=80000.
test('(b) tambah item: pesanan digabung, total benar', async (t) => {
  const dataDir = tmpDataDir(t);
  const session = createSession('CAtest-merge', '+6281234567890');
  const opts = { llm: mockLLM, dataDir };

  const r1 = await handleUserText(session, 'Saya mau pesan 2 slice cheese cake', opts);
  assert.equal(r1.done, false);
  assert.equal(session.order.items.length, 1);
  assert.equal(session.order.total, 60000);

  const r2 = await handleUserText(session, 'tambah 1 brownies', opts);
  assert.equal(r2.done, false);
  assert.match(r2.reply, /Rp80\.000/);
  assert.equal(session.order.items.length, 2);
  const ids = session.order.items.map((i) => i.id).sort();
  assert.deepEqual(ids, ['brownies-lumer', 'cheese-cake-original']);
  assert.equal(session.order.subtotal, 70000);
  assert.equal(session.order.shipping, 10000);
  assert.equal(session.order.total, 80000);
});

// (b2) C2 — item yang sama (id+varian sama) -> qty ditambah, bukan baris baru.
test('(b2) tambah item yang sama: qty diakumulasi', async (t) => {
  const dataDir = tmpDataDir(t);
  const session = createSession('CAtest-merge-same', '+6281234567890');
  const opts = { llm: mockLLM, dataDir };

  await handleUserText(session, 'Saya mau pesan 2 slice cheese cake', opts);
  const r2 = await handleUserText(session, 'tambah 1 cheese cake', opts);
  assert.equal(r2.done, false);
  assert.equal(session.order.items.length, 1);
  assert.equal(session.order.items[0].qty, 3);
  assert.equal(session.order.subtotal, 75000);
  assert.equal(session.order.shipping, 10000);
  assert.equal(session.order.total, 85000);
});

// (c) C2 — jawab "tidak" saat konfirmasi alamat -> diminta alamat ulang,
// confirm_order TIDAK terpanggil (tidak ada pesanan tersimpan).
test('(c) jawab "tidak" saat konfirmasi: alamat diminta ulang, tanpa confirm', async (t) => {
  const dataDir = tmpDataDir(t);
  const session = createSession('CAtest-correct', '+6281234567890');
  const opts = { llm: mockLLM, dataDir };

  await handleUserText(session, 'Saya mau pesan 2 slice cheese cake blueberry', opts);
  await handleUserText(session, 'Jl. Sudirman No. 12 Pekanbaru', opts);
  assert.equal(session.awaiting, null);
  assert.equal(session.order.address, 'Jl. Sudirman No. 12 Pekanbaru');

  const r3 = await handleUserText(session, 'Tidak', opts);
  assert.equal(r3.done, false);
  assert.match(r3.reply, /alamat/i);
  assert.equal(session.awaiting, 'address');
  assert.equal(readOrders(dataDir).length, 0);

  // Alamat baru bisa diberikan dan alur lanjut normal sampai konfirmasi.
  const r4 = await handleUserText(session, 'Jl. Sudirman No. 45 Pekanbaru', opts);
  assert.equal(r4.done, false);
  assert.equal(session.order.address, 'Jl. Sudirman No. 45 Pekanbaru');
  const r5 = await handleUserText(session, 'Ya, benar', opts);
  assert.equal(r5.done, true);
  assert.match(r5.reply, /DM-0001/);
  assert.equal(readOrders(dataDir).length, 1);
  assert.equal(readOrders(dataDir)[0].address, 'Jl. Sudirman No. 45 Pekanbaru');
});

// (d) C3 — "dua belas" -> qty 12 (bukan 2).
test('(d) "dua belas" terbaca qty 12', async (t) => {
  const dataDir = tmpDataDir(t);
  const session = createSession('CAtest-duabelas', '+6281234567890');
  const { reply, done } = await handleUserText(
    session,
    'Saya mau pesan dua belas slice cheese cake',
    { llm: mockLLM, dataDir }
  );
  assert.equal(done, false);
  assert.equal(session.order.items.length, 1);
  assert.equal(session.order.items[0].qty, 12);
  assert.equal(session.order.subtotal, 300000);
  assert.equal(session.order.shipping, 0); // gratis ongkir, subtotal >= 100000
  assert.equal(session.order.total, 300000);
  assert.match(reply, /Rp300\.000/);
});

// (e) C6 — orders.json korup -> file dipindah ke .corrupt + kembali [].
test('(e) orders.json korup: dipindah ke .corrupt, load kembali []', async (t) => {
  const dataDir = tmpDataDir(t);
  const corruptFile = path.join(dataDir, 'orders.json');
  fs.writeFileSync(corruptFile, '{ini bukan json yang valid', 'utf8');

  const orders = loadOrders(dataDir);
  assert.deepEqual(orders, []);
  assert.equal(fs.existsSync(corruptFile), false);
  const leftovers = fs
    .readdirSync(dataDir)
    .filter((f) => f.startsWith('orders.json.corrupt-'));
  assert.equal(leftovers.length, 1);
  assert.match(
    fs.readFileSync(path.join(dataDir, leftovers[0]), 'utf8'),
    /ini bukan json/
  );

  // File yang belum ada tetap kembali [] tanpa file .corrupt.
  const emptyDir = tmpDataDir(t);
  assert.deepEqual(loadOrders(emptyDir), []);
  assert.deepEqual(fs.readdirSync(emptyDir), []);
});

// C2 — intent "batal": pesanan dikosongkan, balas sopan, done=false,
// panggilan tetap jalan untuk pesanan baru.
test('batal: pesanan dikosongkan, bisa pesan lagi', async (t) => {
  const dataDir = tmpDataDir(t);
  const session = createSession('CAtest-cancel', '+6281234567890');
  const opts = { llm: mockLLM, dataDir };

  await handleUserText(session, 'Saya mau pesan 2 slice cheese cake blueberry', opts);
  assert.equal(session.order.items.length, 1);

  const r2 = await handleUserText(session, 'Batalkan pesanan', opts);
  assert.equal(r2.done, false);
  assert.match(r2.reply, /dibatalkan/i);
  assert.deepEqual(session.order.items, []);
  assert.equal(session.order.address, null);
  assert.equal(session.awaiting, null);
  assert.equal(readOrders(dataDir).length, 0);

  const r3 = await handleUserText(session, 'Saya mau pesan 1 brownies', opts);
  assert.equal(r3.done, false);
  assert.equal(session.order.items.length, 1);
  assert.equal(session.order.items[0].id, 'brownies-lumer');
  assert.equal(session.order.total, 30000);
});

// C12 — ucapan "sebentar" / terlalu pendek saat diminta alamat: JANGAN
// disimpan sebagai alamat, tetap menunggu.
test('alamat belum siap: "sebentar" / ucapan pendek tidak disimpan', async (t) => {
  const dataDir = tmpDataDir(t);
  const session = createSession('CAtest-waitaddr', '+6281234567890');
  const opts = { llm: mockLLM, dataDir };

  await handleUserText(session, 'Saya mau pesan 2 slice cheese cake blueberry', opts);
  assert.equal(session.awaiting, 'address');

  const r2 = await handleUserText(session, 'sebentar ya', opts);
  assert.equal(r2.done, false);
  assert.match(r2.reply, /saya tunggu/i);
  assert.equal(session.order.address, null);
  assert.equal(session.awaiting, 'address');

  const r3 = await handleUserText(session, 'Jl. A', opts);
  assert.match(r3.reply, /saya tunggu/i);
  assert.equal(session.order.address, null);
  assert.equal(session.awaiting, 'address');

  const r4 = await handleUserText(session, 'Jl. Sudirman No. 12 Pekanbaru', opts);
  assert.equal(session.order.address, 'Jl. Sudirman No. 12 Pekanbaru');
  assert.equal(session.awaiting, null);
});

// C7 — history dipangkas ke 20 entri terakhir.
test('history dipangkas ke 20 entri', async (t) => {
  const dataDir = tmpDataDir(t);
  const session = createSession('CAtest-history', '+6281234567890');
  const opts = { llm: mockLLM, dataDir };
  for (let i = 0; i < 15; i++) {
    await handleUserText(session, 'Ada menu apa saja?', opts);
  }
  assert.equal(session.history.length, 20);
});
