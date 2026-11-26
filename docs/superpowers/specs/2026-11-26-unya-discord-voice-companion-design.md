# Dokumen Desain — Bot Discord AI Companion Suara Real-Time (Gaya Unya)

> **Status:** Disetujui oleh pengguna (2026-11-26).

---

## 1. Tujuan & Alasan (*Intent & The Why*)

Membangun teman ngobrol AI personal di Discord Voice Channel yang terinspirasi dari prototipe **Unya (`@tgu_non`)**: terasa seperti sedang teleponan atau nongkrong santai bersama teman akrab bersuara imut dan ekspresif, langsung dari laptop pengguna.

Berbeda dengan bot suara tradisional yang hanya "membaca teks", bot ini dirancang agar **benar-benar mendengar warna suara (*timbre*, misal suara *deep*/berat, serak, atau pelan) dan intonasi emosi pengguna secara langsung dari gelombang audio**, lalu merespons secara spontan dengan latensi rendah tanpa membebani laptop.

---

## 2. Diagram Alur Kerja

```mermaid
flowchart LR
    U["Pengguna di Discord VC (Bicara Langsung)"] -->|"Audio Opus 48kHz Stereo + DAVE E2EE"| D["Bridge Bot Discord (Node.js v24 + @snazzah/davey)"]
    D -->|"Decode Opus & Resample ke 16kHz Mono PCM"| G["Gemini Live API (Native Audio + Affective Dialog)"]
    P["persona.md (Sifat & Gaya Bicara)"] -->|"System Instruction"| G
    M["data/memory.json (Ingatan Lokal)"] -->|"Ringkasan & Fakta Obrolan Lalu"| G
    G -->|"Dengar Intonasi & Timbre Suara Langsung"| G
    G -->|"Output Audio 24kHz PCM (Suara Imut Leda/Zephyr)"| D
    G -.->|"Transkrip Latar Belakang (Ringkasan)"| M
    D -->|"Resample 48kHz Stereo & Encode Opus"| U
```

---

## 3. Target, Non-Target, & Anti-Target (*Goals, Non-Goals, Anti-Goals*)

### Target (*Goals*)
- **Percakapan Suara *Real-Time Hands-Free*:** Masuk ke Voice Channel via *slash command*, ngobrol langsung dua arah dengan latensi di bawah 1 detik dan dukungan *barge-in* (bisa langsung memotong saat bot sedang berbicara).
- **Persepsi Akustik Langsung (*Tone & Timbre Awareness*):** Mendengar langsung karakter vokal (suara *deep*, berbisik, ngantuk, antusias, tawa, hela napas) lewat **Gemini Live Native Audio + Affective Dialog**, bukan sekadar membaca hasil teks STT.
- **Suara Imut & Kepribadian Fleksibel:** Menggunakan suara bawaan cewek muda bernada cerah/imut (`Leda` sebagai *default*, bisa diganti ke `Zephyr`, `Aoede`, atau `Laomedeia`), dipadukan dengan Bahasa Indonesia kasual sehari-hari yang sifatnya mudah diedit di `persona.md`.
- **Sesi Obrolan Panjang Tanpa Putus:** Memanfaatkan `contextWindowCompression` (*sliding window*) dan `sessionResumption` agar sesi panggilan bisa berjalan melampaui batas standar 10–15 menit secara mulus.
- **Memori Persisten Ringan:** Menyimpan fakta penting pengguna dan ringkasan sesi sebelumnya secara lokal di `data/memory.json` agar bot ingat obrolan lalu walau laptop sempat dimatikan.
- **Dukungan Mode Solo & Rame:** `/mode solo` sebagai *default* (hanya fokus mendengarkan suara pemilik agar bebas dari suara bocor) dan `/mode rame` untuk ikut nimbrung bersama teman-teman lain di Voice Channel.
- **Kompatibel Penuh Protokol DAVE 2026:** Mendukung enkripsi *end-to-end* suara Discord (**DAVE E2EE**) lewat `@snazzah/davey` agar tidak terkena *disconnect* kode `4017`.

### Non-Target (*Non-Goals*)
- Avatar visual Live2D / VRM di layar atau integrasi VTuber studio.
- Antarmuka *web dashboard* atau aplikasi desktop terpisah.
- Pelatihan atau inferensi lokal *voice cloning* berbasis file `.wav` (seperti RVC/GPT-SoVITS/Coqui).
- Fitur bot serbaguna (pemutar musik, moderasi server, atau leveling).

### Anti-Target (*Anti-Goals*)
- Membuat laptop 8 GB RAM / 2 GB VRAM terasa berat atau *lag* saat dipakai bersamaan dengan Discord atau game.
- Mengubah suara pengguna menjadi teks terlebih dahulu lewat STT biasa (*pipeline* tradisional), karena hal itu membuat AI menjadi "tuli" terhadap warna suara (*deep*) dan intonasi emosi.
- Gaya bicara kaku, formal, dan monoton ala *customer service* atau asisten kantor.
- Mewajibkan instalasi C++ Build Tools / Visual Studio / Python di Windows hanya untuk menyalakan bot.

---

## 4. Batasan Teknis (*Constraints*)

- **Perangkat Target:** Laptop Windows dengan **~8 GB RAM**, GPU **NVIDIA GeForce MX350 (2 GB VRAM)**, dan **Node.js v24.17.0** sudah terpasang. Tidak terdapat `python` maupun `ffmpeg` di sistem `PATH` global.
- **Paket & Eksekusi Windows Bebas Kompilasi Berat:** Wajib mengandalkan paket prebuilt/pure-JS (`discord.js`, `@discordjs/voice`, `@snazzah/davey`, `opusscript`, `libsodium-wrappers`, `ffmpeg-static`, `@google/genai`) agar instalasi berjalan mulus di Windows tanpa *native C++ build toolchain*. Pada Windows PowerShell yang memblokir skrip `npm.ps1` lewat `ExecutionPolicy`, instalasi dan perintah npm dijalankan memakai **`npm.cmd`** `[Keputusan Builder]`.
- **Target Beban Resource:** Penggunaan GPU lokal **0%**, pemakaian RAM bot sekitar ~100–150 MB.
- **Kuota & API:** Berjalan menggunakan **Google AI Studio Free Tier (`GEMINI_API_KEY`)** dan **`DISCORD_BOT_TOKEN`**. Model *default* disetel ke **`gemini-3.8-live`** via `.env` (mendukung Free Tier dengan fitur *affective* & *proactive audio* bawaan), dengan opsi *fallback* ke **`gemini-2.5-flash-native-audio-preview-12-2025`** memakai endpoint **`v1alpha`** (`httpOptions: { apiVersion: "v1alpha" }`) dan penanganan pesan yang jelas jika kuota harian (`429`) tercapai `[Keputusan Builder]`.
- **Privasi Free Tier:** Sesuai ketentuan Google AI Studio Free Tier, audio/percakapan pada tier gratis diproses oleh layanan Google dan dapat ditinjau untuk peningkatan produk.

---

## 5. Pendekatan yang Dipertimbangkan (*Approaches*)

| Pendekatan | Alasan Dipilih / Ditolak | Trade-Off Utama |
| :--- | :--- | :--- |
| **Opsi 1 (Dipilih ✅): Gemini Live API Native Speech-to-Speech** | Satu-satunya opsi ringan yang memproses **gelombang audio mentah langsung** (*audio-to-audio*), sehingga bot benar-benar mendengar suara *deep*, intonasi, napas, dan tawa dengan latensi <1 detik serta beban GPU 0%. | Suara imut memakai preset resmi (`Leda` / `Zephyr` / dll.) yang diarahkan lewat persona, bukan kloning suara karakter anime tertentu dari sampel `.wav`. Terikat batas kuota harian Free Tier. |
| **Opsi 2 (Tidak Dipilih): Modular `STT → LLM → Anime TTS`** | Ditolak karena tahap STT mengubah suaramu menjadi teks polos—semua informasi apakah suaramu *deep*, berbisik, atau bercanda langsung hilang sebelum sampai ke otak AI, serta menambah jeda 1,5–2,5 detik. | Unggul jika syarat mutlaknya kloning suara karakter anime spesifik (misal via Fish Audio), namun mengorbankan kepekaan suara langsung dan spontanitas teleponan. |
| **Opsi 3 (Dieliminasi): Full Lokal Voice Cloning / Avatar Live2D** | Dieliminasi karena membutuhkan minimal 7–8 GB+ VRAM dan RAM besar; tidak mungkin berjalan lancar di MX350 (2 GB VRAM) dan 8 GB RAM bersamaan dengan Discord. | Bebas biaya API dan bebas kuota, tetapi langsung gagal dari sisi perangkat keras pengguna. |

---

## 6. Keputusan Desain & Cara Kerja (*How It Works*)

Bagian berikut memisahkan keputusan langsung dari pengguna dan konfigurasi bawaan yang ditetapkan sebagai **`[Keputusan Builder]`** agar sistem siap pakai:

1. **Lokasi Proyek Implementasi `[Keputusan Builder]`:**
   - Direncanakan di `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot` agar rapi, terisolasi, dan mudah dibuka sebagai *workspace* aktif.

2. **Cakupan Sesi Tunggal, Hemat Kuota, & Jembatan Audio Discord ↔ Gemini Live (`[Keputusan Builder]`):**
   - **Sesi Tunggal Personal & Auto-Leave:** Bot hanya menjalankan **1 sesi Voice Channel aktif** dalam satu waktu (jika dipanggil `/join` saat sudah berada di VC lain, bot hanya boleh dipindahkan oleh pemilik/penanggung jawab sesi atau memberi tahu agar `/leave` dulu). Begitu masuk VC, bot menyapa hangat secara singkat, **hanya mengirim audio saat ada pembicara aktif** (ditambah sedikit jeda hening di akhir kalimat untuk deteksi giliran bicara agar tidak memboroskan kuota Free Tier dengan keheningan kosong), dan **otomatis keluar (*auto-leave*) setelah 30 detik** jika ditinggal sendirian di VC.
   - **Input (Discord → Gemini):** Bot menangkap *stream* Opus 48 kHz stereo per pembicara, melakukan *decode* ke PCM via `opusscript`, lalu melakukan *downsample* ke **16-bit PCM 16 kHz mono** dan mengirimkannya *real-time* lewat `session.sendRealtimeInput`.
   - **Mode Penerimaan Audio:**
     - Pada **`/mode solo` *(default)***: Hanya *user ID* pemilik (`OWNER_DISCORD_ID` di `.env`, atau mengunci pemanggil `/join` selama sesi aktif jika belum diisi) yang audio-nya diteruskan ke Gemini agar obrolan fokus dan bebas dari suara bocor.
     - Pada **`/mode rame`**: Menggunakan **`active-speaker turn-gating`** (mengunci aliran input ke satu pembicara aktif hingga selesai kalimat/jeda singkat, bukan mencampur suara secara mentah agar tidak *clipping* atau membingungkan intonasi) dipadukan dengan **`proactiveAudio`** (bawaan di `gemini-3.8-live` dan diaktifkan via `proactivity: { proactiveAudio: true }` pada `v1alpha` untuk model *preview*) serta aturan di `persona.md` agar bot tahu kapan harus ikut nimbrung dan kapan diam saat teman-temanmu mengobrol satu sama lain.
   - **Output (Gemini → Discord):** Potongan audio **24 kHz mono PCM** dari Gemini di-*upsample* ke 48 kHz stereo PCM dan diputar ke `AudioPlayer` Discord. Jika Gemini mengirim sinyal `serverContent.interrupted` karena pengguna mulai menyela (*barge-in*), pemutaran audio Discord langsung dihentikan seketika.

3. **Persepsi Intonasi, Warna Suara, & Persona (`persona.md`):**
   - **Konfigurasi Audio Emosional & Fallback Endpoint `[Keputusan Builder]`:** Model *default* `gemini-3.8-live` sudah memiliki *affective* & *proactive audio* secara bawaan. Untuk kompatibilitas dengan model *preview* (seperti `gemini-2.5-flash-native-audio-preview-12-2025`), klien mendukung mode **`v1alpha`** (`httpOptions: { apiVersion: "v1alpha" }`) dengan `enableAffectiveDialog: true` dan `proactivity: { proactiveAudio: true }`, serta dilengkapi mekanisme **coba ulang otomatis (*fallback*) tanpa *flag* eksperimental tersebut** apabila *endpoint*/model tertentu membalas error WebSocket `1007` (*unknown field*).
   - **Instruksi Persona (`persona.md`):** Berisi panduan karakter temen ngobrol yang akrab, ceria, imut, dan ekspresif dalam Bahasa Indonesia santai. Disertakan arahan agar AI peka terhadap karakter vokal lawan bicara (misal sadar kalau suaramu terdengar *deep*, capek, atau bersemangat) dan meresponsnya secara natural layaknya teman sungguhan tanpa berkomentar canggung berulang-ulang di setiap kalimat.
   - **Pilihan Suara Default `[Keputusan Builder]`:** Default **`Leda`** (karakter vokal cewek muda bernada tinggi yang cocok untuk kesan imut/ringan), dengan opsi ganti langsung lewat perintah Discord.

4. **Ketahanan Sesi Panjang (>15 Menit) `[Keputusan Builder]`:**
   - Mengaktifkan **`contextWindowCompression`** (`slidingWindow`) di koneksi Live API agar percakapan tidak berhenti saat mendekati batas konteks 15 menit.
   - Mengaktifkan **`sessionResumption`** dengan menyimpan `newHandle` terbaru dari `sessionResumptionUpdate`. Saat menerima pesan `goAway` atau saat WebSocket melakukan rotasi koneksi ~10 menit, bot menyambung ulang secara otomatis di latar belakang tanpa memutus *voice channel*.

5. **Memori Persisten Ringan & Proteksi Profil (`data/memory.json`) `[Keputusan Builder]`:**
   - Mengaktifkan `inputAudioTranscription` dan `outputAudioTranscription` **hanya di latar belakang** (bukan untuk memproses balasan suara, karena respons tetap murni *native audio-to-audio*) guna mencatat teks percakapan selama sesi berlangsung.
   - **Proteksi Memori Mode Rame:** Ekstraksi dan pembaruan fakta pribadi pengguna di `data/memory.json` (nama panggilan, hobi, topik personal) **hanya dijalankan dari percakapan saat `/mode solo`** agar obrolan atau fakta milik teman di `/mode rame` tidak mencemari profil pribadimu.
   - Saat `/leave`, *auto-leave* 30 detik, atau saat bot dimatikan secara normal, ringkasan singkat obrolan solo dan fakta baru diringkas secara ringan dan disimpan ke `data/memory.json`.
   - Saat `/join` berikutnya, isi ringkasan dari `data/memory.json` disisipkan ke dalam `systemInstruction` agar AI tetap ingat obrolan kemarin.

6. **Daftar *Slash Commands* & Hak Akses `[Keputusan Builder]`:**
   - `/join` — Memanggil bot masuk ke Voice Channel tempat kamu berada dan membuka sesi ngobrol.
   - `/leave` — Menyimpan ringkasan memori sesi (jika ada sesi solo), menutup koneksi Live API, dan keluar dari Voice Channel.
   - `/mode [solo|rame]` — Mengganti fokus pendengaran antara khusus kamu saja (`solo`) atau seluruh penghuni VC (`rame`).
   - `/suara [leda|zephyr|aoede|laomedeia]` — Mengganti warna suara preset bot saat itu juga (memulai ulang sesi Live dengan *handle*/konteks memori terbaru).
   - `/reset-memori` — Menghapus ingatan di `data/memory.json` jika ingin memulai kenalan dari nol.
   - **Aturan Izin Perintah:** Perintah pengendali sesi (`/leave`, `/mode`, `/suara`) hanya bisa dijalankan oleh **`OWNER_DISCORD_ID`** (atau pemanggil `/join` sesi aktif / pemilik server jika `OWNER_DISCORD_ID` belum diisi di `.env`). Khusus **`/reset-memori`** wajib berasal dari `OWNER_DISCORD_ID` atau pengguna dengan izin **`ManageGuild`** di server agar teman di VC tidak bisa menghapus memori secara tidak sengaja atau iseng.

---

## 7. Ruang Gerak untuk *Builder* (*What's Left to the Builder*)

Hal teknis berikut diserahkan kepada *builder* pada tahap rencana implementasi & penulisan kode:
- Struktur folder `src/` dan pembagian modul (konfigurasi, Discord client/commands, pengelola *voice receiver & player*, pengelola sesi Gemini Live, penyimpan memori).
- **Penanganan DAVE E2EE pada `VoiceReceiver`:** Mengantisipasi bug transisi dekripsi DAVE di `@discordjs/voice` v0.19.x (`DecryptionFailed(UnencryptedWhenPassthroughDisabled)` / isu `#11419` & PR `#11449`)—*builder* berwenang menguji kecocokan `@discordjs/voice` (misal v0.19.2 dengan *packet error guard* & *auto-rejoin recovery* vs rilis `@discordjs/voice@dev` yang mencakup perbaikan `#11449` + adaptasi `AudioPacket` PR `#11432`) agar tangkapan suara pengguna tidak pernah macet atau diam.
- Pilihan implementasi konversi audio 48kHz stereo ↔ 16kHz/24kHz mono PCM (algoritma resampler *pure-JS* yang hemat CPU atau *pipe* ringan via `ffmpeg-static`) beserta *buffer* ukuran paket agar suara jernih tanpa *stuttering* atau *memory leak*.
- Ambang *debounce* / *pre-roll* lokal dan durasi *trailing silence* pada penerima suara Discord supaya bunyi klik *keyboard*, napas ringan, atau batuk kecil tidak memicu *barge-in* palsu saat bot bicara, namun akhir kalimat tetap terdeteksi cepat oleh VAD.
- Desain *prompt* ringkas untuk pemadatan memori (`memory.json`) memakai panggilan teks ringan terpisah saat sesi berakhir agar ukuran konteks selalu ramping dan tidak boros token.
- Penulisan panduan `README.md` berbahasa Indonesia langkah demi langkah bagi pengguna (cara membuat aplikasi Discord Bot + menyalakan *intents*, cara mengambil `GEMINI_API_KEY` gratis di Google AI Studio, mengisi `.env`, hingga menjalankan bot menggunakan `npm.cmd`).
