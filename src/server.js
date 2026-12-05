import 'dotenv/config';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { buildTwiml } from './twiml.js';
import { handleRelayConnection } from './relay.js';

export const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

app.get('/health', (_req, res) => {
  res.status(200).json({ ok: true });
});

// Webhook suara Twilio: Twilio POST form-encoded ke sini, kita balas TwiML.
// URL WebSocket publik TIDAK di-hardcode: dibaca dari PUBLIC_WSS_URL.
// Bila env tidak diset, diturunkan dari Host request (wss://<host>/relay)
// — cukup untuk uji lokal; di produksi PUBLIC_WSS_URL wajib diisi.
app.post('/voice', (req, res) => {
  const host = req.get('host');
  // Host kosong + PUBLIC_WSS_URL tidak di-set: JANGAN bangun URL
  // "wss://undefined/relay" — tolak dengan 500 + pesan yang jelas.
  if (!process.env.PUBLIC_WSS_URL && !host) {
    console.error(
      'POST /voice ditolak: header Host kosong dan PUBLIC_WSS_URL tidak di-set — tidak bisa membangun URL relay.'
    );
    return res
      .status(500)
      .type('text/plain')
      .send(
        'Konfigurasi relay belum lengkap: header Host kosong dan PUBLIC_WSS_URL tidak di-set.'
      );
  }
  const wssUrl =
    process.env.PUBLIC_WSS_URL || `wss://${host}/relay`;
  try {
    const twiml = buildTwiml(wssUrl);
    res.type('text/xml').status(200).send(twiml);
  } catch (err) {
    console.error('gagal membangun TwiML:', err.message);
    res.status(500).type('text/plain').send('Konfigurasi relay belum lengkap.');
  }
});

const PORT = Number(process.env.PORT ?? 3000);
const server = http.createServer(app);

// WebSocket upgrade hanya di path /relay; path lain ditolak 404.
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const pathname = new URL(req.url ?? '/', `http://${req.headers.host}`).pathname;
  if (pathname !== '/relay') {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});
wss.on('connection', (ws) => handleRelayConnection(ws));

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  server.listen(PORT, () => {
    console.log(`PesanSuara mendengarkan di port ${PORT} (POST /voice, WS /relay)`);
  });
}

export { server };
