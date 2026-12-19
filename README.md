# Bot Energi Sehat

Asisten pribadi berbasis WhatsApp (1-on-1) untuk membantu menjaga konsistensi kebiasaan hidup sehat. Program, jadwal pengingat, hingga gaya bicara dibuat 100% custom per orang.

## Fitur Utama
- **Onboarding "Grill Me" (10–15 menit):** Menggunakan model AI pintar (`AI_MODEL_SMART`) untuk menggali target kesehatan, kesibukan harian, alat yang dimiliki, hambatan, dan preferensi bahasa, lalu menyusun *daily plan* & jadwal pengingat sampai disetujui.
- **Custom Bahasa & Gaya Bicara:** Default formal & tegas (*firm*) seperti personal trainer, tapi user bisa meminta bahasa daerah, santai/gaul, dll kapan saja.
- **Pendampingan Harian Hemat Biaya:** Setelah plan aktif, otomatis pindah ke model cepat & hemat (`AI_MODEL_CHEAP`) untuk pengingat custom, check-in, dan pencatatan log harian.
- **Support Voice Note & Foto:** Menggunakan model multimodal (`AI_MODEL_MEDIA`, misal Gemini Flash di Sumopod) untuk transkrip Voice Note dan membaca foto (estimasi kalori makanan, layar tensi, timbangan, ringkasan olahraga).
- **Fitur Team Hore:** Member bisa mengundang kawan/saudara lewat link `wa.me` siap forward. Team Hore menerima update konsistensi mingguan dan notifikasi otomatis jika member mulai kendor (angka medis sensitif tetap privat).
- **Evaluasi Mingguan:** Setiap Minggu malam bot merangkum progres 7 hari terakhir (pakai `AI_MODEL_SMART`) dan menawarkan penyesuaian plan.

## Cara Menjalankan

1. Salin `.env.example` menjadi `.env` lalu isi `AI_API_KEY`, `AI_BASE_URL`, `BOT_NAME`, dan `BOT_PHONE_NUMBER`.
2. Instal dependensi:
   ```bash
   npm install
   ```
3. Cek koneksi 3 model AI (Sumopod):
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
