const config = require('./config');
const { tanggalHariIniISO } = require('./waktu');

const fn = (name, description, properties = {}, required = []) => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: {
      type: 'object',
      properties,
      required,
    },
  },
});

const SCHEMA_JADWAL_ITEM = {
  type: 'object',
  properties: {
    nama_rutinitas: { type: 'string', description: 'Nama singkat rutinitas, misal "Jalan pagi 20 menit" atau "Cek tensi pagi".' },
    hari_pola: {
      type: 'string',
      description: 'Pola hari: "setiap_hari", "hari_kerja", "akhir_pekan", atau daftar hari dipisah koma misal "senin,rabu,jumat".',
    },
    jam_wib: { type: 'string', description: 'Jam pengingat dalam format 24 jam HH:MM WIB, misal "06:30" atau "20:00".' },
    tipe: { type: 'string', enum: ['PENGINGAT', 'CHECKIN'], description: 'PENGINGAT untuk mulai aktivitas, CHECKIN untuk evaluasi/lapor.' },
    konteks: { type: 'string', description: 'Catatan singkat untuk pesan pengingat, misal "siapkan sepatu dan minum air putih dulu".' },
  },
  required: ['nama_rutinitas', 'hari_pola', 'jam_wib'],
};

const TOOLS_ONBOARDING = [
  fn(
    'simpan_profil_sementara',
    'Simpan informasi yang sudah diceritakan user selama wawancara onboarding agar tidak lupa di giliran berikutnya.',
    {
      nama: { type: 'string', description: 'Nama panggilan user.' },
      gaya_bahasa: { type: 'string', description: 'Preferensi bahasa & gaya bicara user jika disebutkan.' },
      goals: { type: 'array', items: { type: 'string' }, description: 'Target kesehatan utama user.' },
      kesibukan: { type: 'string', description: 'Ringkasan jam bangun, kerja, waktu luang, tidur.' },
      sarana: { type: 'array', items: { type: 'string' }, description: 'Alat/sarana kesehatan yang dimiliki user.' },
      hambatan: { type: 'string', description: 'Hambatan atau pemicu kendor sebelumnya.' },
      catatan_tambahan: { type: 'string', description: 'Info penting lain (misal riwayat/kondisi umum yang perlu diperhatikan).' },
    },
  ),
  fn(
    'simpan_plan_user',
    'Kunci daily plan, jadwal pengingat, dan profil user setelah user menyetujui (ACC) rencana yang ditawarkan. Mengubah status user menjadi AKTIF.',
    {
      nama: { type: 'string', description: 'Nama panggilan user.' },
      gaya_bahasa: { type: 'string', description: 'Gaya bicara & bahasa yang disepakati (default: formal dan firm ala personal trainer).' },
      ringkasan_plan: { type: 'string', description: 'Ringkasan padat daily plan user.' },
      target_utama: { type: 'array', items: { type: 'string' }, description: 'Daftar target terukur user.' },
      metrik_pantauan: { type: 'array', items: { type: 'string' }, description: 'Metrik yang akan dicatat harian/mingguan, misal ["olahraga", "kalori", "tensi", "berat_badan", "rokok"].' },
      daftar_jadwal: {
        type: 'array',
        items: SCHEMA_JADWAL_ITEM,
        description: 'Daftar jadwal pengingat dan check-in harian/mingguan yang sudah disetujui user.',
      },
    },
    ['ringkasan_plan', 'daftar_jadwal'],
  ),
  fn(
    'buat_undangan_team_hore',
    'Buat kode undangan dan template pesan WhatsApp siap forward untuk mengundang kawan/saudara menjadi Team Hore.',
    {
      nama_supporter: { type: 'string', description: 'Nama calon Team Hore jika disebutkan user.' },
      hubungan: { type: 'string', description: 'Hubungan dengan user, misal "istri", "sahabat", "adik".' },
    },
  ),
];

const TOOLS_HARIAN = [
  fn(
    'catat_log_harian',
    'Catat laporan aktivitas, makanan/kalori, tensi, gula darah, berat badan, rokok, tidur, air, atau izin hari ini ke database.',
    {
      kategori: {
        type: 'string',
        enum: ['olahraga', 'makanan', 'tensi', 'gula_darah', 'berat_badan', 'rokok', 'tidur', 'air', 'checkin', 'izin', 'lainnya'],
        description: 'Kategori catatan harian.',
      },
      ringkasan: { type: 'string', description: 'Ringkasan singkat jelas, misal "Jalan pagi 25 menit" atau "Makan siang nasi + ayam bakar (~550 kkal)".' },
      data: {
        type: 'object',
        additionalProperties: true,
        description: 'Data angka/detail terstruktur jika ada, misal {"kalori": 550, "protein_g": 32} atau {"sistolik": 125, "diastolik": 80} atau {"durasi_menit": 25}.',
      },
      tanggal: { type: 'string', description: 'Opsional YYYY-MM-DD (WIB) jika user melaporkan untuk hari kemarin. Kosongkan untuk hari ini.' },
    },
    ['kategori', 'ringkasan'],
  ),
  fn(
    'lihat_progres',
    'Ambil ringkasan progres dan daftar log user untuk beberapa hari terakhir.',
    {
      jumlah_hari: { type: 'integer', description: 'Jumlah hari ke belakang (default 7, maks 30).' },
    },
  ),
  fn(
    'tambah_jadwal',
    'Tambahkan satu jadwal pengingat atau check-in baru untuk user.',
    SCHEMA_JADWAL_ITEM.properties,
    ['nama_rutinitas', 'hari_pola', 'jam_wib'],
  ),
  fn(
    'hapus_jadwal',
    'Hapus satu jadwal pengingat berdasarkan ID jadwal yang terlihat di STATE.',
    {
      jadwal_id: { type: 'integer', description: 'ID jadwal yang akan dihapus.' },
    },
    ['jadwal_id'],
  ),
  fn(
    'perbarui_plan',
    'Perbarui ringkasan daily plan atau target utama user jika ada perubahan rencana.',
    {
      ringkasan_plan: { type: 'string', description: 'Ringkasan plan terbaru.' },
      target_utama: { type: 'array', items: { type: 'string' } },
      metrik_pantauan: { type: 'array', items: { type: 'string' } },
    },
    ['ringkasan_plan'],
  ),
  fn(
    'ubah_gaya_bahasa',
    'Ubah bahasa atau gaya bicara bot sesuai permintaan user (misal bahasa Jawa, Sunda, gaul, santai, atau kembali ke formal & tegas).',
    {
      gaya_bahasa: { type: 'string', description: 'Deskripsi jelas bahasa & gaya bicara baru.' },
    },
    ['gaya_bahasa'],
  ),
  fn(
    'buat_undangan_team_hore',
    'Buat kode undangan dan template pesan WhatsApp siap forward untuk mengundang Team Hore baru.',
    {
      nama_supporter: { type: 'string', description: 'Nama calon Team Hore jika disebutkan.' },
      hubungan: { type: 'string', description: 'Hubungan dengan user, misal "pasangan", "teman".' },
    },
  ),
  fn(
    'nonaktifkan_team_hore',
    'Hapus/nonaktifkan relasi Team Hore berdasarkan ID yang terlihat di STATE.',
    {
      team_hore_id: { type: 'integer', description: 'ID Team Hore yang akan dinonaktifkan.' },
    },
    ['team_hore_id'],
  ),
];

function buatTemplateUndanganTeamHore(namaMember, kodeUndangan, botPhone = config.botPhoneNumber) {
  const teksPraIsi = encodeURIComponent(`Halo, saya mau jadi Team Hore untuk ${namaMember || 'teman saya'} (${kodeUndangan})`);
  const linkWa = botPhone
    ? `https://wa.me/${botPhone}?text=${teksPraIsi}`
    : `(Simpan nomor bot ini lalu kirim pesan: Halo, saya Team Hore ${kodeUndangan})`;

  return [
    `Halo! Aku lagi mulai program hidup sehat pakai asisten WA *${config.botName}*.`,
    `Boleh minta tolong jadi *Team Hore*-ku nggak? Gampang kok, nanti bot-nya cuma ngabarin singkat kalau aku lagi konsisten atau mulai kendor biar kamu bisa japri nyemangatin aku.`,
    `Kalau berkenan, tinggal klik link ini terus langsung pencet kirim ya:\n${linkWa}`,
  ].join('\n\n');
}

function buatEksekutorTools(store) {
  return {
    async simpan_profil_sementara(args, ctx) {
      const profilUpdate = {};
      if (args.goals) profilUpdate.goals = args.goals;
      if (args.kesibukan) profilUpdate.kesibukan = args.kesibukan;
      if (args.sarana) profilUpdate.sarana = args.sarana;
      if (args.hambatan) profilUpdate.hambatan = args.hambatan;
      if (args.catatan_tambahan) profilUpdate.catatan_tambahan = args.catatan_tambahan;

      const fields = { profil: profilUpdate };
      if (args.nama) fields.nama = args.nama;
      if (args.gaya_bahasa) fields.gaya_bahasa = args.gaya_bahasa;

      const updated = store.updateUser(ctx.jid, fields);
      return { ok: true, nama: updated.nama, profil: updated.profil, gaya_bahasa: updated.gaya_bahasa };
    },

    async simpan_plan_user(args, ctx) {
      const userLama = store.pastikanUser(ctx.jid);
      const planBaru = {
        ringkasan_plan: args.ringkasan_plan,
        target_utama: args.target_utama || userLama.profil?.goals || [],
        metrik_pantauan: args.metrik_pantauan || [],
        disetujui_pada: tanggalHariIniISO(),
      };

      const fields = {
        status: 'AKTIF',
        plan: planBaru,
      };
      if (args.nama) fields.nama = args.nama;
      if (args.gaya_bahasa) fields.gaya_bahasa = args.gaya_bahasa;

      store.updateUser(ctx.jid, fields);
      const jadwals = store.gantiSemuaJadwalUser(ctx.jid, args.daftar_jadwal || []);
      return {
        ok: true,
        status: 'AKTIF',
        jumlah_jadwal: jadwals.length,
        jadwal: jadwals.map((j) => ({ id: j.id, jam_wib: j.jam_wib, hari_pola: j.hari_pola, nama_rutinitas: j.nama_rutinitas })),
      };
    },

    async catat_log_harian(args, ctx) {
      const log = store.catatLogHarian(ctx.jid, {
        tanggal: args.tanggal || tanggalHariIniISO(),
        kategori: args.kategori,
        ringkasan: args.ringkasan,
        data: args.data || {},
        sumber: ctx.sumber || 'teks',
      });
      return {
        ok: true,
        id: log.id,
        tanggal: log.tanggal,
        kategori: log.kategori,
        ringkasan: log.ringkasan,
      };
    },

    async lihat_progres(args, ctx) {
      const hari = Math.min(30, Math.max(1, Number(args.jumlah_hari) || 7));
      const ringkasan = store.hitungRingkasanKonsistensi(ctx.jid, hari);
      const logs = store.getLogRentang(ctx.jid, hari).slice(0, 20);
      return {
        ok: true,
        ringkasan,
        logs: logs.map((l) => ({ tanggal: l.tanggal, kategori: l.kategori, ringkasan: l.ringkasan, data: l.data })),
      };
    },

    async tambah_jadwal(args, ctx) {
      try {
        const j = store.tambahJadwalUser(ctx.jid, args);
        return { ok: true, jadwal: j };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },

    async hapus_jadwal(args, ctx) {
      const berhasil = store.hapusJadwalUser(ctx.jid, Number(args.jadwal_id));
      return { ok: berhasil, pesan: berhasil ? 'Jadwal dihapus.' : 'ID jadwal tidak ditemukan.' };
    },

    async perbarui_plan(args, ctx) {
      const user = store.pastikanUser(ctx.jid);
      const planBaru = {
        ...(user.plan || {}),
        ringkasan_plan: args.ringkasan_plan,
        ...(args.target_utama ? { target_utama: args.target_utama } : {}),
        ...(args.metrik_pantauan ? { metrik_pantauan: args.metrik_pantauan } : {}),
        diperbarui_pada: tanggalHariIniISO(),
      };
      store.updateUser(ctx.jid, { plan: planBaru });
      return { ok: true, plan: planBaru };
    },

    async ubah_gaya_bahasa(args, ctx) {
      store.updateUser(ctx.jid, { gaya_bahasa: args.gaya_bahasa });
      return { ok: true, gaya_bahasa: args.gaya_bahasa };
    },

    async buat_undangan_team_hore(args, ctx) {
      const user = store.pastikanUser(ctx.jid);
      const undangan = store.buatUndanganTeamHore(ctx.jid, {
        namaSupporter: args.nama_supporter || null,
        hubungan: args.hubungan || null,
        batasHariKendor: config.teamHore.batasHariKendor,
      });
      const templatePesan = buatTemplateUndanganTeamHore(user.nama, undangan.kode_undangan);
      // Simpan di konteks agar lapisan WA bisa mengirimnya sebagai pesan terpisah (mudah di-forward)
      if (!ctx.pesanTambahan) ctx.pesanTambahan = [];
      ctx.pesanTambahan.push(templatePesan);
      return {
        ok: true,
        kode_undangan: undangan.kode_undangan,
        catatan: 'Template pesan siap forward akan dikirim terpisah tepat setelah balasanmu. Beri tahu user untuk meneruskan pesan di bawah ini ke calon Team Hore-nya.',
      };
    },

    async nonaktifkan_team_hore(args, ctx) {
      const ok = store.nonaktifkanTeamHore(Number(args.team_hore_id), ctx.jid);
      return { ok, pesan: ok ? 'Team Hore dinonaktifkan.' : 'ID Team Hore tidak ditemukan.' };
    },
  };
}

module.exports = {
  TOOLS_ONBOARDING,
  TOOLS_HARIAN,
  buatEksekutorTools,
  buatTemplateUndanganTeamHore,
};
