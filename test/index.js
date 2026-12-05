// Entrypoint test untuk `npm test` (script package.json: `node --test test/`).
//
// Kenapa file ini ada: Node v24.22.1 TIDAK lagi mencari file test di dalam
// direktori yang diberikan sebagai argumen `node --test` — direktori itu
// malah dieksekusi sebagai modul, sehingga `npm test` gagal dengan
// "Cannot find module '.../pesansuara/test'" (terverifikasi juga di proyek
// kosong). Direktori baru bisa dieksekusi bila punya entry (index.js),
// jadi file ini mengimpor semua suite supaya `npm test` menjalankannya
// dalam satu proses.
//
// Perintah kanonik: `npm test`. `node --test` tanpa argumen juga jalan
// (runner menemukan semua file di test/), dan `node --test test/*.test.js`
// menjalankan suite langsung.
import './agent.test.js';
import './relay.test.js';
