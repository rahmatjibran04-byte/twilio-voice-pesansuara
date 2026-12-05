# TEST REPORT — Worker C: Integrasi + Simulasi Panggilan End-to-End

Proyek: PesanSuara (Twilio Voice AI Hackathon, Track 1)
Tanggal: 5 Des 2026 (dibuat Worker C; diperbarui Worker E, 6 Des 2026, perbaikan temuan QA)
LLM: **mock** (`createLLM({ mock: true })`) — tanpa API key, tanpa biaya.
Tidak ada akun Twilio yang dibuat, tidak ada panggilan sungguhan.

## Perbaikan temuan QA (Worker E, 6 Des 2026)

QA independen memberi verdict GAGAL (skor telaah statis ~8,7 < 9,0). Semua
temuan di bawah diperbaiki + dites (lihat "Tes baru" di bawah):

| # | Temuan | Perbaikan |
| --- | --- | --- |
| C1 | Gemini gagal = penelepon mendengar sunyi (SEDANG) | `src/agent.js` `generateReply`: pemanggilan `llm.generate` dibungkus try/catch; bila throw, balas "Maaf, ada gangguan sebentar. Boleh diulang pesanannya?", `done=false`, panggilan tetap jalan. |
| C2 | `take_order` menimpa pesanan (SEDANG) | `src/tools.js` `takeOrder`: item baru DIGABUNG ke `order.items` (id+varian sama → qty ditambah; berbeda → baris baru), subtotal/ongkir/total dihitung ulang. `src/agent.js`: jawab "tidak"/"salah" saat konfirmasi alamat/ringkasan → minta alamat ulang (`awaiting='address'`, `confirm_order` TIDAK dipanggil; dicek SEBELUM LLM). Intent "batal" → pesanan dikosongkan + balas sopan, `done=false`, panggilan tetap jalan. |
| C3 | Mock salah hitung "dua belas" (minor) | `src/llm.js` `parseQty`: kata angka diurutkan dari yang terpanjang dulu ("dua belas" dicek sebelum "dua"). |
| C4 | Flag mati `session.greeted` (minor) | Dihapus dari `src/agent.js` (`createSession`) dan `src/relay.js` (penanda saat `setup`) + komentarnya. |
| C5 | Host kosong → `wss://undefined/relay` (minor) | `src/server.js` POST `/voice`: bila header Host kosong dan `PUBLIC_WSS_URL` tidak di-set → 500 + pesan jelas, tanpa membangun URL. (Header Host yang hilang total sudah ditolak parser HTTP Node dengan 400 sebelum sampai ke Express.) |
| C6 | `orders.json` korup diam-diam jadi `[]` (minor) | `src/orders.js` `loadOrders`: file korup → `console.warn` keras + file dipindah ke `data/orders.json.corrupt-<timestamp>` + mulai dari `[]`. File yang belum ada tetap kembali `[]` tanpa peringatan. |
| C7 | History tidak pernah dipangkas (minor) | `src/agent.js`: history yang dikirim ke LLM dipangkas ke 20 entri terakhir (`slice(-20)`), dan `session.history` ikut dipangkas setelah tiap turn. |
| C10 | Wording ongkir gratis tidak konsisten (minor) | `README.md` + `ARCHITECTURE.md`: "gratis ongkir bila subtotal ≥ Rp100.000" (sesuai kode `>=`). |
| C11 | Inkonsistensi TEST-REPORT (minor) | Catatan soal komentar stale `relay.js` dihapus (komentar itu sudah tidak ada). Klaim hitungan tes diperbaiki — lihat "Koreksi hitungan tes" di bawah. |
| C12 | Penangkapan alamat terlalu rakus (minor) | `src/agent.js`: ucapan saat `awaiting==='address'` yang < 10 karakter ATAU mengandung "sebentar"/"tunggu"/"nanti" → TIDAK disimpan sebagai alamat; balas "Baik, saya tunggu. Boleh sebutkan alamat lengkapnya saat sudah siap?", tetap `awaiting`. Dicek sebelum eksekusi tool (supaya "sebentar ya" tidak terseret jadi `confirm_order`); `take_order` yang jelas tetap dieksekusi. |

Tambahan kecil di luar daftar QA (agar tes (b) bisa lewat alur nyata):
mock LLM di `src/llm.js` kini mengenali kata "tambah" sebagai intent
pesanan (sebelumnya hanya "pesan"/"mau"/"beli"). Alur demo tidak berubah.

## Yang diubah/dibuat

| File | Aksi |
| --- | --- |
| `src/agent.js` | Ditulis ulang: `generateReply` + `handleUserText` memakai LLM + tools asli (`llm.js`, `tools.js`, `prompts.js`). State machine: LLM → eksekusi toolCalls (`get_menu` / `take_order` / `confirm_order`) → susun balasan suara → tangkap alamat saat `session.awaiting === 'address'` → `done` hanya setelah `confirm_order` ok. LLM default: Gemini asli bila `GEMINI_API_KEY` ada di env, mock bila tidak. Worker E: `createSession` kehilangan flag mati `greeted` (C4); tambah intercept batal/koreksi, try/catch LLM (C1), pemangkasan history (C7), dan cek alamat-belum-siap (C12). |
| `src/twiml.js` | Dihapus: atribut `welcomeGreeting` + konstanta `WELCOME_GREETING`. Sapaan satu-satunya sekarang dari agen via WebSocket (`GREETING` di `relay.js`). |
| `test/mock-twilio-client.js` | Baru: klien WS pura-pura jadi Twilio. `runDemoFlow({ port })` (dipakai `relay.test.js`) + mode manual `node test/mock-twilio-client.js --run [port]`. |
| `test/agent.test.js` | Baru: 4 unit test (`node:test`, LLM mock, direktori data sementara per test). Worker E: +9 test (a–e + batal + alamat-belum-siap + history). |
| `test/relay.test.js` | Baru: 1 test e2e server sungguhan (port acak) + mock client + cek `/health` & `/voice`. Snapshot/restore `data/orders.json`; lock file di `/tmp` supaya dua proses test tidak berebut `orders.json`. Worker E: +1 test C5 (Host kosong → 500). |
| `test/index.js` | Baru: entrypoint `npm test`. Alasan: Node v24.22.1 tidak lagi mencari file test di direktori argumen `node --test test/` (direktori dieksekusi sebagai modul → `Cannot find module '.../test'`, terverifikasi juga di proyek kosong). File ini mengimpor kedua suite. |
| `test/TEST-REPORT.md` | File ini. |

File yang TIDAK diubah Worker C maupun Worker E: `src/prompts.js`,
`src/twiml.js` (setelah Worker C), `data/menu.json`, `package.json`.
Worker E mengubah: `src/agent.js`, `src/tools.js`, `src/llm.js`,
`src/orders.js`, `src/server.js`, `src/relay.js`, `test/agent.test.js`,
`test/relay.test.js`, `README.md` (1 baris), `ARCHITECTURE.md` (1 baris).

## Hasil `npm test` (perintah kanonik) — setelah perbaikan Worker E

```
> pesansuara@0.1.0 test
> node --test test/

✔ alur demo lengkap: pesan -> alamat -> konfirmasi (26.825508ms)
✔ tanya menu: balasan berisi nama menu + harga (1.2002ms)
✔ pesan item yang tidak ada: balasan sopan, tanpa crash (1.744056ms)
✔ konfirmasi tanpa alamat: tidak selesai (done=false) (1.06729ms)
✔ (a) LLM gagal: balasan fallback sopan, done=false, sesi tetap jalan (3.507532ms)
✔ (b) tambah item: pesanan digabung, total benar (1.400521ms)
✔ (b2) tambah item yang sama: qty diakumulasi (0.93342ms)
✔ (c) jawab "tidak" saat konfirmasi: alamat diminta ulang, tanpa confirm (1.349374ms)
✔ (d) "dua belas" terbaca qty 12 (0.811387ms)
✔ (e) orders.json korup: dipindah ke .corrupt, load kembali [] (1.404928ms)
✔ batal: pesanan dikosongkan, bisa pesan lagi (0.810796ms)
✔ alamat belum siap: "sebentar" / ucapan pendek tidak disimpan (0.775574ms)
✔ history dipangkas ke 20 entri (1.144226ms)
✔ e2e: simulasi panggilan demo lewat WS /relay (72.681481ms)
✔ POST /voice header Host kosong: 500, tanpa wss://undefined (21.279529ms)
ℹ tests 15
ℹ pass 15
ℹ fail 0
```

Juga PASS: `node --test` (31/31) dan `node --test test/*.test.js` (15/15).

### Koreksi hitungan tes (C11)

Klaim lama "11/11" untuk `node --test` BUKAN salah hitung: runner
mengeksekusi `test/mock-twilio-client.js` sebagai satu file tes (tanpa
test case di dalamnya, tercatat 1 entri lolos) DI SAMPING kedua suite.
Jadi saat suite berisi 5 tes: 5 × 2 kali jalan + 1 file mock client = 11
entri. Jumlah test case-nya sendiri 5 per jalan (10 bila dihitung dua
kali jalan). Sekarang: `npm test` = 15 test case; `node --test` = 31
entri (15 × 2 + 1 file mock client).

## Skenario yang dites

### Unit test — `test/agent.test.js` (LLM mock, `handleUserText` langsung)

| # | Skenario | Hasil |
| --- | --- | --- |
| 1 | Alur demo lengkap: "Saya mau pesan 2 slice cheese cake blueberry" → "Jl. Sudirman No. 12 Pekanbaru" → "Ya, benar" | PASS. Balasan 1 menyebut `Rp60.000` + tanya alamat; balasan 2 merangkum + minta konfirmasi; balasan 3 menyebut `DM-0001` + `Rp60.000`, `done=true`. Pesanan tersimpan di `orders.json` sementara dengan isi yang benar. |
| 2 | Tanya menu: "Ada menu apa saja?" | PASS. Balasan berisi `Cheese Cake`, `Rp25.000`, `Brownies Lumer`, jam buka `09:00`. |
| 3 | Pesan item tidak ada: "Saya mau pesan 2 slice pizza" | PASS. Balasan sopan (`Maaf, boleh diulang?...`), tanpa crash, `order.items` tetap kosong, tidak ada pesanan tersimpan. |
| 4 | Konfirmasi tanpa alamat: pesan → "Ya, benar" | PASS. `done=false`, balasan minta alamat (`Alamat antarnya belum ada...`), tidak ada pesanan tersimpan. |

### Tes baru — perbaikan QA (Worker E, `test/agent.test.js` + `test/relay.test.js`)

| # | Skenario | Hasil |
| --- | --- | --- |
| (a) | C1 — LLM mock yang throw ("API kuota habis") | PASS. Balasan persis "Maaf, ada gangguan sebentar. Boleh diulang pesanannya?", `done=false`, pesanan kosong; turn berikutnya dengan LLM normal tetap jalan. |
| (b) | C2 — pesan 2 cheese cake lalu "tambah 1 brownies" | PASS. Order berisi KEDUA item, subtotal 70000, ongkir 10000, total 80000 (50000+20000+10000), balasan menyebut `Rp80.000`. |
| (b2) | C2 — tambah item yang sama (id+varian sama) | PASS. 2 cheese cake + "tambah 1 cheese cake" → 1 baris qty 3, subtotal 75000, total 85000. |
| (c) | C2 — jawab "Tidak" saat konfirmasi alamat | PASS. Balasan minta alamat ulang, `awaiting='address'`, tidak ada pesanan tersimpan (`confirm_order` tidak terpanggil); alamat baru bisa diberikan lalu konfirmasi sukses `DM-0001` dengan alamat baru. |
| (d) | C3 — "dua belas" | PASS. qty 12, subtotal 300000, ongkir 0 (gratis, subtotal ≥ 100000), total 300000. |
| (e) | C6 — `orders.json` korup | PASS. `loadOrders` kembali `[]`, file asli dipindah ke `orders.json.corrupt-<timestamp>` (isi korup utuh di file pindahan), file yang belum ada tetap `[]` tanpa file `.corrupt`. |
| batal | C2 — "Batalkan pesanan" | PASS. Balasan "pesanan dibatalkan", order kosong, `done=false`; pesan baru sesudahnya jalan normal (1 brownies, total 30000). |
| C12 | Alamat belum siap: "sebentar ya" lalu "Jl. A" | PASS. Keduanya dibalas "Baik, saya tunggu...", alamat tetap `null`, tetap `awaiting`; alamat lengkap sesudahnya tersimpan normal. |
| C7 | History dipangkas | PASS. 15 turn tanya menu → `session.history.length` tetap 20. |
| C5 | `POST /voice` header Host kosong | PASS. Status 500, bodi "header Host kosong dan PUBLIC_WSS_URL tidak di-set", tanpa `wss://undefined`. Verifikasi manual tambahan: header Host yang hilang total ditolak parser HTTP Node dengan 400 sebelum sampai ke Express — juga aman. |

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

### Verifikasi manual Worker E — `npm start` + mock client (port 3102)

Setelah semua perbaikan: `curl /health` → `{"ok":true}`;
`curl -X POST /voice` → TwiML valid (`wss://localhost:3102/relay`,
tanpa `welcomeGreeting`); `node test/mock-twilio-client.js --run 3102`
→ `E2E PASS`, pesan `end` diterima, pesanan `DM-0001` Rp60.000
tersimpan lalu dihapus (`data/` kembali hanya `menu.json`). Alur demo
tidak berubah. C5 dicek terpisah via raw socket: request `POST /voice`
dengan header `Host:` kosong → 500 + pesan jelas, tanpa
`wss://undefined`; request tanpa header Host sama sekali → 400 dari
parser HTTP Node sebelum sampai ke Express.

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
- **Sapaan**: relay mengirim `GREETING` saat `setup`, jadi
  `generateReply` tidak lagi punya cabang sapaan — sapaan pembuka hanya
  dari relay. Flag `session.greeted` yang dulu ditandai relay sudah
  dihapus (Worker E, C4) karena tidak dipakai. Panggilan `handleUserText`
  langsung (unit test) tidak menyapa dulu; itu disengaja agar turn
  pertama langsung memproses ucapan user.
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
- Perilaku bila `GEMINI_API_KEY` ada tapi kuota/error dari API Gemini
  (live): jalur fallback-nya sudah dites lewat mock yang throw (tes (a)),
  tapi error Gemini asli belum pernah terpicu end-to-end.
