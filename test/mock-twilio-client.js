// Klien WebSocket pura-pura jadi Twilio Conversation Relay.
// Dipakai untuk simulasi panggilan end-to-end TANPA akun Twilio:
// connect ke ws://localhost:PORT/relay, kirim setup, lalu kirim prompt
// berurutan sesuai alur demo dan kumpulkan semua pesan `text` dari server.
//
// Dipakai dua cara:
//   1. Diimpor test/relay.test.js: runDemoFlow({ port }).
//   2. Manual: node test/mock-twilio-client.js --run [port]
//      (butuh server jalan dulu, mis. PORT=3000 npm start).
//      Mode manual SENGAJA butuh flag --run, supaya file ini aman bila
//      `node --test` ikut mengeksekusinya: tanpa flag, tidak terjadi apa-apa.

import WebSocket from 'ws';

// Alur demo (harus sama dengan skenario di test/agent.test.js).
export const DEMO_STEPS = [
  {
    prompt: 'Saya mau pesan 2 slice cheese cake blueberry',
    expect: ['Rp60.000', 'alamat'],
  },
  {
    prompt: 'Jl. Sudirman No. 12 Pekanbaru',
    expect: ['Jl. Sudirman No. 12 Pekanbaru', 'benar'],
  },
  {
    prompt: 'Ya, benar',
    expect: ['DM-0001', 'Rp60.000'],
  },
];

function assertIncludes(actual, expected, where) {
  for (const needle of expected) {
    if (!actual.toLowerCase().includes(needle.toLowerCase())) {
      throw new Error(
        `${where}: balasan tidak mengandung "${needle}". Balasan: "${actual}"`
      );
    }
  }
}

export async function runDemoFlow({
  port,
  callSid = 'CAtest-e2e',
  from = '+6281234567890',
  to = '+6280000000000',
  steps = DEMO_STEPS,
  timeoutMs = 10000,
} = {}) {
  if (!port) throw new Error('runDemoFlow butuh port server.');
  const ws = new WebSocket(`ws://localhost:${port}/relay`);
  const texts = []; // semua token `text` dari server, berurutan
  const waiters = []; // antrean penunggu pesan text berikutnya
  let ended = false;
  let endWaiter = null;

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (msg.type === 'text' && typeof msg.token === 'string') {
      texts.push(msg.token);
      const waiter = waiters.shift();
      if (waiter) waiter(msg.token);
    } else if (msg.type === 'end') {
      ended = true;
      if (endWaiter) endWaiter(true);
    }
  });

  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', (err) =>
      reject(new Error(`gagal connect ke ws://localhost:${port}/relay: ${err.message}`))
    );
  });

  function nextText() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('timeout menunggu balasan text dari server')),
        timeoutMs
      );
      waiters.push((token) => {
        clearTimeout(timer);
        resolve(token);
      });
    });
  }

  function waitForEnd(ms = 3000) {
    if (ended) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      endWaiter = (value) => {
        clearTimeout(timer);
        resolve(value);
      };
    });
  }

  try {
    ws.send(JSON.stringify({ type: 'setup', callSid, from, to }));
    const greeting = await nextText();
    assertIncludes(greeting, ['Dapur Manis'], 'sapaan setup');

    const replies = [];
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      ws.send(
        JSON.stringify({ type: 'prompt', voicePrompt: step.prompt, last: true })
      );
      const reply = await nextText();
      replies.push(reply);
      assertIncludes(reply, step.expect, `langkah ${i + 1} ("${step.prompt}")`);
    }

    const endReceived = await waitForEnd();
    return { greeting, replies, texts, ended: endReceived };
  } finally {
    try {
      ws.close();
    } catch {
      // abaikan
    }
  }
}

// ---- Mode manual: node test/mock-twilio-client.js --run [port] ----
const isMain =
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain && process.argv.includes('--run')) {
  const port = Number(process.argv[process.argv.indexOf('--run') + 1] || process.env.PORT || 3000);
  runDemoFlow({ port })
    .then((result) => {
      console.log('=== Hasil simulasi panggilan (mock Twilio) ===');
      console.log('Sapaan:', result.greeting);
      result.replies.forEach((reply, i) => {
        console.log(`Langkah ${i + 1}: ${reply}`);
      });
      console.log('Pesan end diterima:', result.ended);
      console.log('E2E PASS: semua substring yang diharapkan ada.');
    })
    .catch((err) => {
      console.error('E2E FAIL:', err.message);
      process.exit(1);
    });
}
