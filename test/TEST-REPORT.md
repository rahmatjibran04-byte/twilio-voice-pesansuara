# TEST REPORT — Worker C: Integrasi + Simulasi Panggilan End-to-End

Proyek: PesanSuara (Twilio Voice AI Hackathon, Track 1)
Tanggal: 5 Des 2026
LLM: **mock** (`createLLM({ mock: true })`) — tanpa API key, tanpa biaya.
Tidak ada akun Twilio yang dibuat, tidak ada panggilan sungguhan.

## Yang diubah/dibuat

| File | Aksi |
| --- | --- |
| `src/agent.js` | Ditulis ulang: `generateReply` + `handleUserText` memakai LLM + tools asli (`llm.js`, `tools.js`, `prompts.js`). `createSession` TIDAK diubah. State machine: LLM → eksekusi toolCalls (`get_menu` / `take_order` / `confirm_order`) → susun balasan suara → tangkap alamat saat `session.awaiting === 'address'` → `done` hanya setelah `confirm_order` ok. LLM default: Gemini asli bila `GEMINI_API_KEY` ada di env, mock bila tidak. |
| `src/twiml.js` | Dihapus: atribut `welcomeGreeting` + konstanta `WELCOME_GREETING`. Sapaan satu-satunya sekarang dari agen via WebSocket (`GREETING` di `relay.js`). |
| `test/mock-twilio-client.js` | Baru: klien WS pura-pura jadi Twilio. `runDemoFlow({ port })` (dipakai `relay.test.js`) + mode manual `node test/mock-twilio-client.js --run [port]`. |
| `test/agent.test.js` | Baru: 4 unit test (`node:test`, LLM mock, direktori data sementara per test). |
| `test/relay.test.js` | Baru: 1 test e2e server sungguhan (port acak) + mock client + cek `/health` & `/voice`. Snapshot/restore `data/orders.json`; lock file di `/tmp` supaya dua proses test tidak berebut `orders.json`. |
| `test/index.js` | Baru: entrypoint `npm test`. Alasan: Node v24.22.1 tidak lagi mencari file test di direktori argumen `node --test test/` (direktori dieksekusi sebagai modul → `Cannot find module '.../test'`, terverifikasi juga di proyek kosong). File ini mengimpor kedua suite. |
| `test/TEST-REPORT.md` | File ini. |

File Worker A/B TIDAK diubah: `server.js`, `relay.js`, `llm.js`, `tools.js`,
`prompts.js`, `orders.js`, `menu.json`, `package.json`.

## Hasil `npm test` (perintah kanonik)

```
> pesansuara@0.1.0 test
> node --test test/

✔ alur demo lengkap: pesan -> alamat -> konfirmasi (32.360971ms)
✔ tanya menu: balasan berisi nama menu + harga (1.162063ms)
✔ pesan item yang tidak ada: balasan sopan, tanpa crash (1.744186ms)
✔ konfirmasi tanpa alamat: tidak selesai (done=false) (1.254942ms)
✔ e2e: simulasi panggilan demo lewat WS /relay (84.516975ms)
ℹ tests 5
ℹ pass 5
ℹ fail 0
```

Juga PASS: `node --test` (11/11, suite jalan dua kali — via `index.js` +
langsung — lock menjaga `orders.json` tetap deterministik) dan
`node --test test/*.test.js` (5/5).

## Skenario yang dites

### Unit test — `test/agent.test.js` (LLM mock, `handleUserText` langsung)

| # | Skenario | Hasil |
| --- | --- | --- |
| 1 | Alur demo lengkap: "Saya mau pesan 2 slice cheese cake blueberry" → "Jl. Sudirman No. 12 Pekanbaru" → "Ya, benar" | PASS. Balasan 1 menyebut `Rp60.000` + tanya alamat; balasan 2 merangkum + minta konfirmasi; balasan 3 menyebut `DM-0001` + `Rp60.000`, `done=true`. Pesanan tersimpan di `orders.json` sementara dengan isi yang benar. |
| 2 | Tanya menu: "Ada menu apa saja?" | PASS. Balasan berisi `Cheese Cake`, `Rp25.000`, `Brownies Lumer`, jam buka `09:00`. |
| 3 | Pesan item tidak ada: "Saya mau pesan 2 slice pizza" | PASS. Balasan sopan (`Maaf, boleh diulang?...`), tanpa crash, `order.items` tetap kosong, tidak ada pesanan tersimpan. |
| 4 | Konfirmasi tanpa alamat: pesan → "Ya, benar" | PASS. `done=false`, balasan minta alamat (`Alamat antarnya belum ada...`), tidak ada pesanan tersimpan. |

### Integrasi — `test/relay.test.js` (server sungguhan, port acak)

| # | Cek | Hasil |
| --- | --- | --- |
| 1 | `GET /health` → `{"ok":true}` | PASS |
| 2 | `POST /voice` → TwiML valid, ada `<ConversationRelay` + `wss://`, **tanpa `welcomeGreeting`** | PASS |
| 3 | WS `/relay`: setup → sapaan `Halo, selamat datang di Dapur Manis...` | PASS |
| 4 | Prompt 1 "Saya mau pesan 2 slice cheese cake blueberry" → balasan berisi `Rp60.000` + tanya alamat | PASS |
| 5 | Prompt 2 "Jl. Sudirman No. 12 Pekanbaru" → rangkuman + `Apakah sudah benar?` | PASS |
| 6 | Prompt 3 "Ya, benar" → `DM-0001` + `Rp60.000`, lalu server kirim pesan `end` | PASS |
| 7 | `data/orders.json` berisi 1 pesanan sesuai spek (lihat bawah) | PASS |

Transkrip persis dari log server saat e2e:

```
[CAtest-e2e] caller: Saya mau pesan 2 slice cheese cake blueberry
[CAtest-e2e] agent: Pesanan Anda: 2 slice Cheese Cake, varian Blueberry. Subtotal Rp50.000, ongkir Rp10.000, total Rp60.000. Boleh sebutkan alamat antarnya?
[CAtest-e2e] caller: Jl. Sudirman No. 12 Pekanbaru
[CAtest-e2e] agent: Pesanan Anda: 2 slice Cheese Cake, varian Blueberry. Subtotal Rp50.000, ongkir Rp10.000, total Rp60.000. Alamat antar: Jl. Sudirman No. 12 Pekanbaru. Apakah sudah benar?
[CAtest-e2e] caller: Ya, benar
[CAtest-e2e] agent: Pesanan Anda sudah dikonfirmasi. Nomor pesanan DM-0001. Total Rp60.000. Terima kasih sudah memesan di Dapur Manis.
```

### Verifikasi manual — `npm start` + mock client (port 3101)

`curl /health` → `{"ok":true}`. `curl -X POST /voice` → TwiML tanpa
`welcomeGreeting` (grep = 0). `node test/mock-twilio-client.js --run 3101`
→ `E2E PASS`, pesan `end` diterima. Isi `data/orders.json` hasil e2e
(sebelum dibersihkan):

```json
[
  {
    "items": [
      {
        "id": "cheese-cake-original",
        "name": "Cheese Cake Original",
        "variant": "Blueberry",
        "qty": 2,
        "price": 25000,
        "unit": "slice",
        "lineTotal": 50000
      }
    ],
    "address": "Jl. Sudirman No. 12 Pekanbaru",
    "name": null,
    "subtotal": 50000,
    "shipping": 10000,
    "total": 60000,
    "orderNumber": "DM-0001",
    "status": "confirmed",
    "createdAt": "2026-12-05T16:41:21.638Z"
  }
]
```

Sesuai spek: 1 pesanan, `DM-0001`, 2× `cheese-cake-original` varian
Blueberry, subtotal 50000, ongkir 10000, total 60000, alamat
"Jl. Sudirman No. 12 Pekanbaru". Pesanan tes sudah dihapus sesudahnya;
`data/` kembali hanya berisi `menu.json`.

## Catatan / temuan selama kerja

- **Perilaku `node --test test/` di Node v24.22.1**: argumen direktori tidak
  lagi dicari isinya — direktori dieksekusi sebagai modul dan gagal
  (`Cannot find module`). Ini perilaku Node, bukan bug proyek; script
  `test` di `package.json` sudah begitu sejak Worker A/B. Diatasi dengan
  `test/index.js` (entrypoint yang mengimpor suite) **tanpa mengubah
  `package.json`**.
- **GEMINI_API_KEY ter-set di environment shell ini** (nilai tidak pernah
  dicetak/disimpan). Agen tetap memakai mock di semua pengujian:
  unit test menginjeksi mock secara eksplisit, `relay.test.js` menghapus
  env var itu sebelum panggilan pertama (LLM default dibuat lazy).
  Bila key ada saat `npm start` produksi, agen memakai Gemini asli.
- **Sapaan**: relay menandai `session.greeted = true` saat `setup`, jadi
  `generateReply` tidak lagi punya cabang sapaan — sapaan pembuka hanya
  dari relay. Panggilan `handleUserText` langsung (unit test) tidak
  menyapa dulu; itu disengaja agar turn pertama langsung memproses
  ucapan user.
- **Komentar duplikasi sapaan di `relay.js`** (baris akhir file) kini
  kedaluwarsa — isinya masih menyebut TwiML "sudah punya welcomeGreeting".
  File itu milik Worker A dan tidak saya ubah; sebaiknya koordinator
  membersihkan komentarnya.
- **Mock LLM**: item yang tidak dikenal ("pizza") tidak pernah mencapai
  `take_order` — mock mengembalikan balasan fallback sopan tanpa toolCall.
  Jalur error `take_order` (mis. varian salah) sudah ditangani kodenya
  (balasan = pesan error tool) tapi belum terpicu lewat mock; perlu
  Gemini asli / mock yang lebih kaya untuk menguji jalur itu end-to-end.

## Yang BELUM dites

- Panggilan Twilio sungguhan (nomor live, Conversation Relay nyata).
- STT/TTS Google id-ID asli (aksen, lafal "cheese cake", bising telepon).
- LLM Gemini asli (function calling nyata, bukan mock berbasis kata kunci).
- Jalur error `take_order` lewat percakapan (varian tidak ada, qty di luar
  1–20) — baru ditangani di kode, belum terpicu dalam simulasi.
- Interupsi (`interrupt`), DTMF, dan panggilan yang ditutup mendadak.
- Perilaku bila `GEMINI_API_KEY` ada tapi kuota/error dari API Gemini.
