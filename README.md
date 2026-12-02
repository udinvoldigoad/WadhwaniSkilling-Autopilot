# Wadhwani Autopilot

Alat bantu lokal untuk mengerjakan kursus Wadhwani Skilling lewat browser. Bot membuka pelajaran, menonton atau melewati video, menjawab soal, dan mengisi refleksi. Sebuah **panel mengambang** di pojok layar memberi tahu apa yang sedang dikerjakan bot dan kapan kamu perlu turun tangan.

Bot memakai **Playwright** (mengendalikan browser Chromium) dan **9Router** (perantara ke model AI).

> ⚠️ **Baca dulu:** bot **mengirim jawaban atas nama akun yang sedang login**, termasuk pada soal dengan percobaan terbatas. Jawaban yang sudah terkirim tidak bisa dibatalkan. Baca bagian [Risiko penggunaan](#risiko-penggunaan) sebelum memakai.

---

## Daftar isi

1. [Yang dibutuhkan](#1-yang-dibutuhkan)
2. [Unduh proyek](#2-unduh-proyek)
3. [Jalankan installer](#3-jalankan-installer)
4. [Siapkan 9Router dan AI](#4-siapkan-9router-dan-ai)
5. [Menjalankan pertama kali](#5-menjalankan-pertama-kali)
6. [Memakai panel](#6-memakai-panel)
7. [Kunci jawaban dan hasil teramati](#7-kunci-jawaban-dan-hasil-teramati)
8. [Masalah umum](#8-masalah-umum)
9. [Pengaturan lanjutan](#9-pengaturan-lanjutan)
10. [Instalasi manual](#10-instalasi-manual-tanpa-installer)
11. [Memperbarui bot](#11-memperbarui-bot)

---

## 1. Yang dibutuhkan

| Kebutuhan | Keterangan |
|---|---|
| **Windows 10 / 11** | Panel mengambang memakai fitur Windows. |
| **Koneksi internet** | Untuk instalasi dan saat bot berjalan. Koneksi yang putus-putus bisa membuat progres tidak tersimpan. |
| **Akun Wadhwani Skilling** | Kamu login sendiri di jendela browser bot. |
| **Akses model AI lewat 9Router** | API key dan nama model dari penyedia yang kamu hubungkan ke 9Router. Lihat [langkah 4](#4-siapkan-9router-dan-ai). |
| **± 1 GB ruang disk** | Untuk Node.js, dependensi, dan Chromium. |

Node.js, Chromium, dan 9Router **dipasang otomatis** oleh installer. Kamu tidak perlu memasangnya sendiri.

## 2. Unduh proyek

Pilih salah satu cara:

- **Pakai Git** (lebih mudah diperbarui nanti):
  ```powershell
  git clone <alamat-repo> wadhwani-autopilot
  cd wadhwani-autopilot
  ```
- **Tanpa Git:** unduh ZIP repo, lalu ekstrak ke folder biasa, misalnya `C:\Users\<nama>\wadhwani-autopilot`.

> Hindari folder yang disinkronkan otomatis (OneDrive, Google Drive) dan folder dengan izin terbatas seperti `C:\Program Files`.

## 3. Jalankan installer

1. Buka folder proyek, lalu **klik dua kali `Pasang Bot Windows.bat`**.
2. Jendela hitam akan menampilkan 6 tahap. Tunggu sampai selesai, biasanya 3–10 menit tergantung internet.

| Tahap | Yang terjadi |
|---|---|
| 1/6 | Memeriksa Node.js 22+. Kalau belum ada, dipasang otomatis (Windows mungkin meminta izin administrator, pilih **Yes**). |
| 2/6 | Memasang dependensi proyek (`npm ci`). |
| 3/6 | Mengunduh browser Chromium untuk bot. |
| 4/6 | Memasang 9Router kalau belum ada. |
| 5/6 | Membuat file `.env` dan **menanyakan pengaturan AI**: `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_VISION_MODEL`. Kalau belum punya API key, tekan **Enter** saja. Pengaturannya bisa diisi nanti dari panel. |
| 6/6 | Memeriksa instalasi (`typecheck` dan tes simulasi lokal yang tidak menyentuh akun kursus). |

3. Instalasi berhasil kalau muncul tulisan hijau **`Instalasi selesai.`**

Installer **aman dijalankan ulang**. Langkah yang sudah selesai akan dilewati. Kalau ada tahap yang gagal, baca pesan merah **GAGAL: …**, perbaiki penyebabnya (biasanya koneksi internet), lalu klik dua kali installer lagi.

## 4. Siapkan 9Router dan AI

Bot meminta jawaban ke model AI melalui **9Router**, sebuah router lokal yang kompatibel dengan OpenAI.

1. Buka **PowerShell** atau **Command Prompt**, ketik `9router`, lalu tekan Enter. Dashboard 9Router akan terbuka.
2. Di dashboard, **hubungkan penyedia/model AI** yang kamu punya, lalu catat:
   - **API key** dari 9Router
   - **Nama model** yang tersedia (contoh: `cx/gpt-6.1-sol`)
3. Biarkan 9Router **tetap berjalan** selama bot dipakai. Kalau 9Router mati, panel menampilkan **"AI belum nyala"**.
4. Isi pengaturan AI dengan salah satu cara:
   - **Lewat panel (paling mudah):** setelah panel terbuka (lihat [langkah 5](#5-menjalankan-pertama-kali)), klik ikon **⚙ (Pengaturan AI)**. Isi endpoint (`http://localhost:20128/v1`), API key, dan nama model, lalu simpan.
   - **Lewat file `.env`:** buka `.env` dengan Notepad dan isi:
     ```
     AI_BASE_URL=http://localhost:20128/v1
     AI_API_KEY=api-key-kamu
     AI_MODEL=nama-model-kamu
     # opsional, model khusus untuk membaca gambar
     # AI_VISION_MODEL=
     ```

> Model yang dipakai sebaiknya **bisa membaca gambar**. Bot memakainya untuk membaca isi slide yang berupa gambar (tabel, surel, gelembung percakapan). Kalau model utamamu tidak bisa, isi `AI_VISION_MODEL` dengan model lain yang bisa.

## 5. Menjalankan pertama kali

1. Pastikan **9Router sudah berjalan**.
2. **Klik dua kali `Mulai Bot.bat`.** Tiga hal akan muncul:
   - jendela terminal **"Bot Wadhwani - jangan ditutup"** (biarkan terbuka; menutupnya = bot dan panel berhenti),
   - jendela **Chromium** bot di halaman beranda Wadhwani,
   - **panel mengambang** di pojok kanan bawah.
3. **Login** ke akun Wadhwani di jendela Chromium bot. Cukup sekali: sesi login tersimpan di folder `.profile/`.
4. Di panel, atur **Berhenti setelah** menjadi **1 pelajaran** untuk percobaan pertama.
5. Klik **Pilih pelajaran**, lalu di Chromium buka satu pelajaran sampai **sidebar Pra-Kelas** terlihat.
6. Kembali ke panel, lalu klik **Sudah, lanjutkan**. Bot mulai bekerja.
7. Pantau panel sampai selesai, lalu periksa tanda centang dan nilai di situs.

Kalau hasilnya sudah sesuai, naikkan **Berhenti setelah** untuk sesi berikutnya.

## 6. Memakai panel

Panel bisa **digeser** dari bagian kosong mana pun dan selalu tampil di atas jendela lain.

### Tombol

| Tombol | Fungsi |
|---|---|
| **Lanjutkan** | Melanjutkan sesi. Kalau Chromium sedang membuka halaman pelajaran, bot mulai dari situ; kalau tidak, dari posisi terakhir yang tersimpan. |
| **Pilih pelajaran** | Kamu memilih sendiri pelajarannya di Chromium, lalu klik **Sudah, lanjutkan**. |
| **Ulangi aktivitas yang sedang terbuka** | Mengulang satu aktivitas yang **sudah tercentang** tapi hasilnya kurang (misalnya Pikirkan yang salah atau Praktikkan bernilai rendah). Buka dulu aktivitasnya di Chromium sampai tersorot di sidebar, lalu klik tombol ini. |
| **Berhenti setelah − N +** | Jumlah pelajaran yang dikerjakan dalam satu sesi. |
| **Hentikan** | Menghentikan bot sekarang. Soal yang sedang dikerjakan bisa terpotong. |
| **⚙** | Pengaturan AI. |
| **—** | Meringkas panel menjadi satu baris. |
| **✕** | Menyembunyikan panel. Tekan **Enter** di jendela terminal untuk memunculkannya lagi. |

### Arti tampilan

| Tampilan | Artinya | Yang perlu kamu lakukan |
|---|---|---|
| 🟢 **Berjalan** | Bot sedang bekerja, misalnya *Menjawab soal* atau *Melewati video*. | Tidak ada. |
| **Pelajaran 3 dari 8** + bar hijau | Progres sesi. | — |
| 🟡 **Butuh bantuanmu** (kotak kuning) | Bot berhenti dan menunggu, misalnya soal yang tidak bisa diisi bot. | Ikuti petunjuk di kotak, kerjakan di Chromium. Bot lanjut sendiri. |
| 🟡 **Giliran kamu** + **Sudah, lanjutkan** | Bot menunggu konfirmasimu. | Kerjakan yang diminta, lalu klik tombolnya. |
| ⚠ **N perlu dicek nanti** | Ada aktivitas yang belum tercentang, macet, atau terkunci. Bot tetap jalan. | Klik untuk melihat daftarnya. Setelah sesi selesai, buka aktivitas itu dan pakai **Ulangi aktivitas yang sedang terbuka**. |
| 🔴 **Bot berhenti** | Bot keluar karena error (misalnya 9Router mati). | Baca pesannya, perbaiki, lalu klik **Lanjutkan**. |
| **AI belum nyala** | 9Router tidak bisa dihubungi. | Jalankan `9router`. Panel siap sendiri begitu 9Router menyala. |

## 7. Kunci jawaban dan hasil teramati

Folder **`story-dump/`** berisi bahan yang membantu bot menjawab lebih tepat:

| File | Isi | Dipakai untuk |
|---|---|---|
| `katalog.md`, `statements.md`, `kunci.json` | Daftar soal dan jawaban dari sebagian paket materi. | Dicocokkan dengan opsi di layar sebelum bertanya ke AI. |
| `teramati.json` | **Catatan otomatis** dari setiap jawaban yang dinilai ✅/❌ oleh situs. | Soal yang pernah dijawab benar langsung dijawab sama; jawaban yang pernah salah dihindari. |

Jadi makin sering bot dijalankan, makin sedikit tebakan. Kalau memakai bot di beberapa perangkat, **commit `teramati.json` sesekali** supaya perangkat lain ikut memakai catatan terbaru.

Kunci jawaban hanya mencakup sebagian modul. Soal di modul lain dijawab AI, lalu hasilnya dicatat ke `teramati.json`.

## 8. Masalah umum

| Masalah | Penyebab dan solusi |
|---|---|
| Panel: **AI belum nyala** / log: `AI nggak bisa terhubung` | 9Router belum berjalan. Jalankan `9router`, tunggu sampai dashboard terbuka. |
| **Profil .profile masih dipakai jendela Chrome bot lain** | Ada jendela Chromium bot atau `Mulai Bot.bat` lama yang masih terbuka. Tutup semuanya, lalu jalankan ulang. |
| **Panel sudah jalan (port 4317 dipakai)** | Jendela terminal "Bot Wadhwani" lama masih terbuka. Tutup dulu. |
| Panel mengambang tidak muncul | Tekan **Enter** di jendela terminal. Kalau tetap tidak muncul, tambahkan baris `set PANEL_POPUP=1` di `Mulai Bot.bat` (lihat [Pengaturan lanjutan](#9-pengaturan-lanjutan)), lalu jalankan ulang. Panel akan tampil sebagai jendela browser kecil. |
| Dialog **"Pemutar SCORM … koneksi Internet Anda tidak dapat diandalkan"** | Internet sempat putus saat progres disimpan. Bot mengklik OK dan mengulang aktivitas otomatis (maksimal 2×). Pastikan koneksi stabil. |
| ⚠ **Masih belum tercentang: …** | Tanda centang di sidebar belum muncul. Buka aktivitasnya di Chromium: kalau tercentang, abaikan; kalau belum, pakai **Ulangi aktivitas yang sedang terbuka**. |
| Nilai Praktikkan rendah | Buka Praktikkan, lalu klik **Ulangi aktivitas yang sedang terbuka**. Bot memakai catatan dari percobaan sebelumnya. |
| **Node.js tidak ditemukan** setelah instalasi | Tutup semua jendela terminal, buka lagi, lalu jalankan installer sekali lagi. |
| Installer gagal di **npm ci** atau **Chromium** | Biasanya karena internet. Periksa koneksi, lalu jalankan installer lagi. Kalau masih gagal, hapus folder `node_modules` dan ulangi. |
| Ingin melihat apa yang dikerjakan bot | Buka folder `logs/`. Setiap sesi punya file `run-TANGGAL_JAM.log`. |

## 9. Pengaturan lanjutan

Pengaturan bot ditulis di file `.env` (buka dengan Notepad, satu pengaturan per baris). Perubahan berlaku saat sesi bot berikutnya dimulai.

| Pengaturan | Fungsi | Contoh |
|---|---|---|
| `AI_BASE_URL` | Alamat endpoint 9Router. | `http://localhost:20128/v1` |
| `AI_API_KEY` | API key 9Router. | — |
| `AI_MODEL` | Model AI utama. | `cx/gpt-6.1-sol` |
| `AI_VISION_MODEL` | Model pembaca gambar (kalau berbeda dari model utama). | — |
| `MAX_PELAJARAN` | Batas pelajaran untuk mode terminal (`npm start`). Di panel, pakai **Berhenti setelah**. | `5` |
| `SKIP_VIDEO` | `0` = tonton semua video, `1` = selalu lewati video. Default: kalau `story-dump/` ada, video dilewati dengan menggeser progres ke ujung, kecuali di **Praktikkan** (tidak pernah dilewati karena soalnya muncul di akhir video). | `0` |

**Pengaturan panel** dibaca saat `Mulai Bot.bat` dijalankan, **bukan dari `.env`**. Buka `Mulai Bot.bat` dengan Notepad dan tambahkan barisnya tepat **sebelum** baris `node node_modules\tsx\dist\cli.mjs src\panel.ts`:

| Baris yang ditambahkan | Fungsi |
|---|---|
| `set PANEL_POPUP=1` | Panel tampil sebagai jendela browser kecil, bukan panel mengambang. |
| `set PANEL_PORT=4320` | Mengganti port panel lokal (bawaan `4317`) kalau port itu dipakai aplikasi lain. |

**Mode terminal (tanpa panel):** jalankan `npm start` di folder proyek, lalu ikuti petunjuk di terminal. Opsi tambahannya:
- `START_URL=<alamat pelajaran>` untuk langsung membuka pelajaran tertentu;
- `RESUME=0` untuk memilih pelajaran sendiri walau ada posisi tersimpan;
- `REDO=Praktikkan,Pikirkan 2` untuk mengulang item bernama itu di setiap pelajaran.

## 10. Instalasi manual (tanpa installer)

Kalau installer tidak bisa dipakai, buka PowerShell di folder proyek dan jalankan:

```powershell
# 1. Pasang Node.js 22 LTS atau lebih baru dari https://nodejs.org
# 2. Dependensi dan browser
npm ci
npx playwright install chromium
# 3. 9Router
npm install --global 9router
# 4. File pengaturan
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
# 5. Periksa instalasi
npm run typecheck
npm test
```

Installer juga bisa dijalankan tanpa pertanyaan:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-windows.ps1 -NonInteractive `
  -AiBaseUrl "http://localhost:20128/v1" -AiApiKey "KUNCI_KAMU" -AiModel "NAMA-MODEL"
```

Opsi lainnya: `-SkipTests` (lewati tes), `-SkipBrowser` (lewati unduh Chromium), `-AiVisionModel "NAMA"`.

## 11. Memperbarui bot

1. Tutup jendela terminal "Bot Wadhwani" (bot dan panel ikut berhenti).
2. Ambil versi terbaru: `git pull` (atau unduh ZIP baru, lalu salin `.env`, `.profile/`, dan `story-dump/teramati.json` dari folder lama).
3. Klik dua kali **`Pasang Bot Windows.bat`** lagi untuk memasang dependensi baru. Pengaturan `.env` yang lama tetap dipakai.
4. Jalankan **`Mulai Bot.bat`** seperti biasa.

---

## Risiko penggunaan

- **Pembatalan sertifikat Wadhwani Skilling.** Jika penggunaan bot atau AI melanggar aturan program, penyelenggara dapat menolak penerbitan sertifikat atau mencabut sertifikat yang sudah terbit. Periksa ketentuan sertifikasi program sebelum menggunakan bot untuk aktivitas yang dinilai.
- **Akun dan penilaian.** Gunakan hanya pada akun dan aktivitas yang memang mengizinkan otomasi serta penggunaan AI. Periksa aturan penyelenggara, khususnya untuk penilaian, refleksi pribadi, dan sertifikasi. Lisensi kode tidak memberikan izin untuk mengotomasi layanan pihak ketiga.
- **Jawaban dan progres.** AI dapat salah memahami soal atau mengirim umpan balik yang tidak mewakili pendapatmu. Perubahan tampilan kursus juga bisa membuat bot salah memilih atau berhenti. Periksa nilai dan tanda selesai di situs; pesan *jawaban terkirim* belum berarti *progres terkonfirmasi*.
- **Privasi dan biaya.** Teks soal, pilihan jawaban, dan pada aktivitas tertentu gambar slide dapat dikirim melalui 9Router ke penyedia model yang dikonfigurasi. Router lokal tidak selalu berarti pemrosesan lokal. Periksa kebijakan penyedia dan biaya API sebelum memulai.
- **Data di komputer.** `.env` berisi kunci API, `.profile/` menyimpan sesi login, dan `logs/` dapat berisi URL pelajaran, jawaban, serta tangkapan layar. Jangan unggah folder atau file tersebut. `story-dump/` berisi materi kursus dan kunci jawaban: simpan repo dalam keadaan **privat**. Jika melaporkan masalah, bagikan hanya potongan log yang diperlukan setelah menyamarkan data pribadi.

## Kontribusi dan lisensi

Untuk mengusulkan perbaikan, jelaskan masalah dan langkah reproduksinya. Untuk perubahan alur, tambahkan tes dengan halaman simulasi di `tests/`, lalu jalankan `npm run typecheck` dan `npm test` sebelum mengajukan *pull request*. Jangan sertakan kredensial. Pertahankan interaksi melalui UI; jangan memalsukan nilai atau status selesai.

Kode proyek tersedia dengan **[Lisensi MIT](LICENSE)**. Kamu boleh menggunakan, memodifikasi, dan mendistribusikan kode dengan menyertakan pemberitahuan hak cipta dan lisensinya. Kontribusi yang diajukan untuk digabungkan ke proyek menggunakan lisensi yang sama. Lisensi ini tidak mencakup materi kursus, merek Wadhwani, atau dependensi pihak ketiga. Perangkat lunak disediakan tanpa jaminan.
