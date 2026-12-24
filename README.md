# Bot Energi Sehat

Pendamping hidup sehat 1-on-1 lewat WhatsApp. User ngobrol dengan **Vita dari Energi Sehat**, yang membantu menyusun rencana kebiasaan sehat sesuai keseharian user, mengingatkan di jam yang user pilih, dan mencatat progres lewat chat, voice note, atau foto.

## Karakter Vita
- **Hangat, sabar, dan suportif**, seperti teman yang paham kesehatan. Bukan personal trainer yang galak, bukan dokter, bukan robot pengingat. Tidak menghakimi saat user bolong.
- Nama Vita hanya disebut sekali di sapaan pembuka. Kalau ditanya, Vita jujur bahwa dia asisten AI.
- Memanggil user dengan sopan sesuai pilihannya (Mas/Mbak/Kak/Pak/Bu + nama). Gaya bahasa bisa diubah kapan saja, misalnya bahasa daerah atau lebih santai.
- **Pertanyaan kesehatan tetap dijawab** secara edukatif (angka normal, penyebab umum, tips aman, tanda harus ke dokter) dengan disclaimer ringan. Vita tidak memberi diagnosis pasti, tidak mengubah dosis obat, dan **tidak pernah menulis link**.
- **Tanda bahaya** (nyeri dada, gejala stroke, sesak berat, pingsan/kejang, perdarahan, keinginan menyakiti diri, tensi atau gula darah ekstrem) dideteksi otomatis. Vita lalu mengutamakan arahan ke IGD atau 119/112.

## Gaya Chat
- Maksimal **2 bubble** per balasan, paragraf pendek (sekitar 3 baris di layar HP), dan emoji secukupnya. Paragraf yang kepanjangan dipecah otomatis di `src/format.js`.
- Pertanyaan tertutup memakai **pilihan bernomor** (`1. Mau`, `2. Nanti dulu`). User cukup membalas angkanya.
- Rencana ditulis per poin. Penjelasan lengkap baru diberikan kalau user memintanya, dan Vita yang menawarkan.
- Obrolan harian ditutup dengan pernyataan, bukan pancingan seperti "lanjut terus?" atau "gimana?".

## Alur User
1. **Kenalan singkat.** Sapaan pembuka dan tanya panggilan, video note sambutan (kalau filenya ada), lalu ajakan simpan nomor lewat kartu kontak. Masing-masing sekali saja.
2. **Tawaran program.** Setelah sekitar 3 sampai 4 balasan user, Vita memberi 1 insight dari ceritanya dan menawarkan program dengan pilihan bernomor.
3. **Susun rencana.** Umur, jenis kelamin, cedera/penyakit, dan kehamilan (bila relevan) dicek dulu, lalu Vita mengusulkan rencana dan jam pengingat. Setelah disimpan, user menerima **kartu ringkasan rencana** (fokus, jadwal, Plan B, hal yang perlu diperhatikan).
4. **Team Hore.** Vita bertanya dulu apakah user mau ditemani. **Undangan siap terusin** baru dikirim kalau user setuju.
5. **Harian.** User lapor kapan saja. Vita mencatat, memberi 1 insight, dan menyesuaikan rencana bila perlu.

## Fitur
- **Model AI bertingkat:** `AI_MODEL_SMART` untuk onboarding, evaluasi mingguan, & obrolan dengan Team Hore, `AI_MODEL_CHEAP` untuk obrolan harian, pengingat, dan sapaan, serta `AI_MODEL_MEDIA` untuk voice note & foto (estimasi kalori, layar tensi, timbangan).
- **Profil otomatis:** setiap giliran, model hemat mengekstrak info baru di belakang layar (panggilan, kondisi, kebiasaan, domisili, catatan peristiwa). Ada juga `faktor_kesehatan` dinamis (stres, lembur, riwayat keluarga, gula/garam/kafein, dan lain-lain) yang digabung tanpa menghapus faktor lama. Di mode harian, Vita sesekali menggali faktor ini dengan halus.
- **Catatan harian:** olahraga, makanan, tensi, gula darah, berat badan, rokok, tidur, air, izin. Laporan dobel tidak tercatat dua kali. Catatan yang salah bisa dikoreksi atau dihapus lewat obrolan ("tensi tadi salah, harusnya 130/90").
- **Pengingat yang sadar konteks:**
  - Pengingat dilewati kalau user sedang izin, dan berubah jadi apresiasi kalau rutinitasnya sudah dilakukan.
  - Pengingat yang terlewat (misalnya bot restart) disusulkan sampai 30 menit tanpa terkirim dobel.
  - Jadwal mengikuti **zona waktu user (WIB/WITA/WIT)**, yang ditebak dari domisili atau disebut langsung oleh user.
- **Jeda & lanjut:** user bisa minta rehat ("jeda dulu seminggu, lagi mudik"). Selama jeda, pengingat, sapaan, rekap, dan kabar ke Team Hore berhenti. Cukup bilang "lanjut" untuk menyalakan lagi.
- **Sapaan lembut:** member yang mulai sepi disapa sekali per masa sepi, sehari sebelum Team Hore dikabari. User yang berhenti di tengah kenalan disapa sekali saja, dan tidak disapa kalau dia jelas tidak mau lanjut.
- **Team Hore:**
  - Undangan dikirim setelah user setuju, dan diarahkan ke minimal 2 orang. Satu link bisa dipakai banyak orang; member tidak ditanya siapa orangnya. Kalau belum ada yang bergabung, member ditawari sekali lagi setelah 3 hari.
  - Orang yang bergabung ditanya langsung nama dan hubungannya, dikirimi kartu kontak, lalu ditawari info komunitas dan programnya sendiri. Kalau dia ikut, dia nanti juga ditawari undangan Team Hore-nya sendiri, dan orang yang dia dukung disarankan jadi yang pertama dikirimi.
  - Team Hore menerima kabar mingguan dan kabar saat member mulai kendor (maksimal 2 kali per masa sepi). Angka medis dan isi obrolan tetap privat. Balas `stop` untuk berhenti.
  - Kalau member mengeluarkan seseorang, link lamanya ikut mati dan undangan berikutnya memakai kode baru.
- **Info komunitas:** info resmi Energi Sehat dan Elowrie ada di `src/komunitas.js`, dikirim sebagai template saat ada yang bertanya. Member diajak memantau status WhatsApp nomor bot sekali, setelah evaluasi mingguan pertama. Vita dilarang mengklaim khasiat produk atau mengarang promo.
- **Simpan kontak otomatis:** begitu nama user diketahui, nomornya disimpan ke kontak WhatsApp nomor bot sebagai `Nama (Energi Sehat)`, supaya status dari nomor bot bisa sampai ke dia. Sebaliknya, user tetap harus menyimpan nomor bot sendiri lewat kartu kontak.
- **Anti-spam:** pengingat dan rekap diistirahatkan kalau user diam lebih dari 7 hari (nyala lagi begitu dia membalas), dan pesan otomatis dikirim dengan jeda acak.
- **Mengajak ngobrol duluan:** kalau user sepi, Vita menyapa dengan topik yang nyambung dengan rencananya, maksimal sekali sehari di rentang `JAM_INISIATIF`. Tidak dikirim kalau obrolan terakhir kurang dari 3 jam lalu, sapaan sebelumnya belum dibalas, ada pengingat dalam 2 jam, atau user sedang jeda. User bisa mematikannya lewat obrolan ("jangan chat duluan ya").
- **Admin lewat chat:** nomor di `ADMIN_JIDS` bisa mengatur promo sambil ngobrol biasa dengan Vita, lihat [Admin & Promo](#admin--promo).
- **Evaluasi mingguan** setiap Minggu malam, dengan pilihan rencana tetap, diringanin, atau dinaikin. Dilewati untuk rencana yang baru berjalan kurang dari 4 hari. Hari izin tidak dihitung sebagai hari bolong.
- **Hapus data:** user mengetik `hapus data`, lalu membalas `YA HAPUS` dalam 10 menit. Semua profil, rencana, jadwal, catatan, riwayat obrolan, dan relasi Team Hore terhapus permanen.
- **Lapisan WhatsApp:** pesan beruntun digabung, satu user diproses berurutan (tidak paralel), mendukung voice note, foto, stiker, dokumen, dan kutipan balasan. Grup dan channel diabaikan.

## Perintah Khusus User
| Ketik | Fungsi |
| --- | --- |
| `hapus data` lalu `YA HAPUS` | Hapus semua data permanen (dengan konfirmasi) |
| `HORE-XXXX-XXXX` | Aktivasi jadi Team Hore dari link undangan |
| `stop` atau `berhenti team hore` | Berhenti jadi Team Hore |
| `stop promo` | Berhenti menerima info promo |
| `mulai` | Team Hore yang ingin ikut didampingi untuk dirinya sendiri |

Selain itu semuanya lewat obrolan biasa, misalnya "geser pengingat jadi jam 7 malam", "jeda dulu 3 hari", "rencananya diringanin dong", atau "pakai bahasa Jawa ya".

## Admin & Promo
Isi nomor admin di `.env`, lalu restart bot. Penulisan nomornya bebas, pisahkan dengan koma kalau lebih dari satu.

```
ADMIN_JIDS=6281234567890,0898-7654-3210
```

Admin cukup chat ke nomor bot seperti ke rekan kerja, tanpa format perintah. Teks, voice note, atau foto poster juga bisa. Contohnya:

- "minggu ini ada diskon 20% di gym partner ya, sampe minggu"
- "perpanjang sampe akhir taun deh"
- "promo sekarang apa? udah sampe ke berapa orang?"
- "stop promonya, partnernya batal"

Aturannya:

- Setiap promo baru, Vita menunjukkan contoh pesan yang bakal diterima user.
- Admin yang bukan peserta tidak ditanya soal kesehatan dan tidak ditawari program. Kalau mau mencoba sebagai user, tinggal bilang "aku mau coba programnya".
- Admin yang juga peserta tetap didampingi seperti biasa di chat yang sama.
- Data dan isi obrolan user lain tetap privat, termasuk dari admin. Kirim serentak ke semua user belum tersedia.
- Detail promonya tetap diunggah manual ke status WhatsApp nomor bot.

Cara promo sampai ke user: ajakan cek status WhatsApp dikirim 10 sampai 40 menit setelah obrolan selesai, maksimal sekali sehari, jam 08:00 sampai 21:00 waktu user. Tidak dikirim kalau user sedang sakit, sedih, izin, jeda, atau sudah membalas `stop promo`. Kalau tidak ada promo, Vita tidak menyebut promo sama sekali.

Promo tersimpan di `data/promo.txt` (lokasi bisa diganti lewat `FILE_PROMO`) dan boleh juga diedit langsung, tanpa restart:

```
# baris berawalan # diabaikan
mulai: 2027-01-01
sampai: 2027-01-31
diskon 20% di gym partner
```

`mulai:` dan `sampai:` opsional. Tanggal yang salah format membuat promo dianggap tidak ada.

## Video Note Sambutan
Simpan video di `data/video-sambutan.mp4` (lokasi bisa diganti lewat `VIDEO_SAMBUTAN`). Selama filenya belum ada, langkah ini dilewati.

- Format: MP4 (H.264 + AAC), rasio 1:1, maksimal 60 detik.
- `ffmpeg` perlu terpasang di server supaya video punya gambar pratinjau (`sudo apt install ffmpeg`).
- Dikirim sekali per user baru. Kalau gagal terkirim, balasan teksnya tetap jalan.
- Untuk uji coba, pakai video contoh 2 detik: `cp assets/video-testing.mp4 data/video-sambutan.mp4`. Selama terpasang, user baru juga menerimanya, jadi ganti dengan video asli atau hapus setelah selesai.

## Cara Menjalankan

1. Salin `.env.example` menjadi `.env` lalu isi `AI_API_KEY`, `AI_BASE_URL`, `BOT_NAME`, `BOT_PERSONA_NAME`, dan `BOT_PHONE_NUMBER`.
2. Instal dependensi:
   ```bash
   npm install
   ```
3. Cek koneksi 3 model AI, termasuk dukungan tool calling dan output JSON:
   ```bash
   npm run cek-ai
   ```
4. Uji alur percakapan di terminal tanpa WhatsApp:
   ```bash
   npm run sim
   ```
5. Jalankan unit test otomatis:
   ```bash
   npm test
   ```
6. Jalankan bot WhatsApp (scan QR saat pertama kali):
   ```bash
   npm start
   ```

## Catatan Data
- Database SQLite ada di `data/energi-sehat.db` (bisa diganti lewat `DB_PATH`). Migrasi skema berjalan otomatis saat start, dan DB lama dicadangkan dulu ke `data/backups/`.
- Folder `data/` tidak ikut Git, jadi `promo.txt` dan `video-sambutan.mp4` ditaruh langsung di server.
- Jam di kolom jadwal adalah **jam lokal user** sesuai `profil.zona_waktu` (default WIB). Tugas harian (cek kendor, rekap mingguan) memakai jam WIB dari `.env`.
