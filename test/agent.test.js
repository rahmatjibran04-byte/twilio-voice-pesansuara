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
