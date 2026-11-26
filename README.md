# Mei-chan — Discord Voice Companion

Bot teman ngobrol AI **real-time** di Discord Voice Channel dengan suara imut (`Leda` / `Zephyr`) yang terinspirasi dari **Unya (`@tgu_non`)**.  
Berjalan ringan di laptop Windows (0% pemakaian GPU, ~100–150 MB RAM) dengan **Gemini Live Native Audio**, sehingga bot benar-benar mendengar intonasi dan warna suaramu (misalnya suara *deep*, pelan, atau bersemangat) langsung dari gelombang audio.

---

## Fitur Utama

- **Ngobrol Suara Real-Time + Barge-In:** Langsung teleponan di Voice Channel dengan jeda <1 detik dan bisa disela di tengah kalimat.
- **Peka Warna Suara & Intonasi:** Memakai *audio-to-audio* langsung (bukan STT teks kaku) agar bot merasakan nada bicara dan karakter vokalmu.
- **Tahan Lama (>15 Menit) & Hemat Kuota Gratis:** Otomatis menyambung sesi via `sessionResumption` + `contextWindowCompression`, hanya mengirim audio saat bicara, dan otomatis keluar setelah 30 detik jika ditinggal sendirian di VC.
- **Mode Solo & Rame Aman Memori:** Mode `solo` fokus ke suaramu dan menyimpan ringkasan cerita ke `data/memory.json`; mode `rame` memakai *turn-gating* bergantian tanpa mencemari profil pribadimu.
- **Siap Enkripsi Discord DAVE 2026:** Sudah terpasang `@snazzah/davey` dan `opusscript` tanpa butuh instalasi Python atau C++ Build Tools.

---

## 1. Persiapan Token Discord & Gemini (Gratis)

### A. Buat Bot Discord (`DISCORD_BOT_TOKEN` & `DISCORD_CLIENT_ID`)
1. Buka **[Discord Developer Portal](https://discord.com/developers/applications)** lalu klik **New Application** (beri nama misal `Mei-chan`).
2. Di menu kiri **General Information**, salin **Application ID** → ini adalah nilai **`DISCORD_CLIENT_ID`**.
3. Masuk ke menu **Bot**:
   - Klik **Reset Token** lalu salin tokennya → ini adalah nilai **`DISCORD_BOT_TOKEN`** (jangan dibagikan ke siapa pun!).
4. Invite bot ke server Discord pribadimu lewat menu **OAuth2 → URL Generator**:
   - Centang **Scopes**: `bot` dan `applications.commands`
   - Centang **Bot Permissions**: `Connect`, `Speak`, `Use Voice Activity`, `Send Messages`, `View Channels`
   - Buka URL yang muncul di bawah, lalu pilih server Discord-mu.

### B. Ambil API Key Gratis Google AI Studio (`GEMINI_API_KEY`)
1. Buka **[Google AI Studio API Key](https://aistudio.google.com/apikey)** dengan akun Google.
2. Klik **Create API Key** lalu salin kuncinya → ini adalah nilai **`GEMINI_API_KEY`**.

### C. Opsional: Ambil User ID Discord Kamu (`OWNER_DISCORD_ID`)
1. Di Discord: buka **User Settings → Advanced → aktifkan Developer Mode**.
2. Klik kanan profilmu di server lalu pilih **Copy User ID**.
3. Jika diisi di `.env`, hanya kamu yang bisa didengar pada `/mode solo` serta memegang kendali `/leave`, `/mode`, `/suara`, dan `/reset-memori`.

---

## 2. Instalasi & Menjalankan di Windows PowerShell

> **Penting untuk Windows:** Jika perintah `npm` ditolak PowerShell (*ExecutionPolicy*), gunakan **`npm.cmd`** seperti contoh di bawah.

1. Masuk ke folder proyek:
   ```powershell
   cd E:\PROJECT-ASALAN\unya-discord-bot
   ```

2. Pasang paket (jika belum terpasang):
   ```powershell
   npm.cmd install
   ```

3. Salin `.env.example` menjadi `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
   Lalu buka file `.env` dan isi `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, `GEMINI_API_KEY` (dan `OWNER_DISCORD_ID` kalau mau dikunci khusus akunmu).

4. Daftarkan *slash commands* ke Discord (cukup sekali di awal):
   ```powershell
   npm.cmd run register
   ```

5. Nyalakan bot:
   ```powershell
   npm.cmd start
   ```

---

## 3. Daftar Perintah di Discord

- `/join` — Panggil Mei-chan masuk ke Voice Channel tempat kamu berada.
- `/leave` — Simpan ringkasan obrolan solo dan keluarkan Mei-chan dari Voice Channel.
- `/mode [solo|rame]` — Pilih **Solo** (fokus kamu + simpan memori) atau **Rame** (nimbrung bersama teman VC tanpa mengubah memori pribadi).
- `/suara [Leda|Zephyr|Aoede|Laomedeia]` — Ganti preset suara Mei-chan kapan saja saat sedang di VC (bawaan: **Leda**).
- `/reset-memori` — Menghapus catatan memori di `data/memory.json` (khusus pemilik / admin server).

---

## 4. Kustomisasi Kepribadian & Troubleshooting

- **Ubah sifat/nama panggilan:** Edit langsung file `persona.md` lalu panggil ulang `/join`.
- **Error `429 RESOURCE_EXHAUSTED`:** Kuota gratis Google AI Studio sedang penuh sesaat; tunggu beberapa menit lalu coba lagi.
- **Model preview 2.5:** Jika ingin memakai model `gemini-2.5-flash-native-audio-preview-12-2025`, ubah `GEMINI_LIVE_MODEL` di `.env` — bot otomatis memakai endpoint `v1alpha` beserta mekanisme *fallback* aman.
