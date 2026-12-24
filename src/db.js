const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  tanggalISO,
  tanggalHariIniISO,
  tanggalMundurISO,
  jamMenitLokal,
  zonaUser,
  normalisasiJam,
  normalisasiHariPola,
} = require('./waktu');

const VERSI_SKEMA = 5;

// Kolom yang ditambahkan setelah skema awal (v2: jeda pendampingan, v3: penanda sapaan otomatis, v4: jeda terjadwal, v5: batas kabar kendor)
const KOLOM_TAMBAHAN = [
  { tabel: 'users', kolom: 'jeda_sampai', tipe: 'TEXT' },
  { tabel: 'users', kolom: 'terakhir_sapa_kendor', tipe: 'TEXT' },
  { tabel: 'users', kolom: 'terakhir_sapa_onboarding', tipe: 'TEXT' },
  { tabel: 'users', kolom: 'jeda_mulai', tipe: 'TEXT' },
  { tabel: 'team_hore', kolom: 'jumlah_alert_kendor', tipe: 'INTEGER NOT NULL DEFAULT 0' },
];

// Kolom users yang bisa diubah langsung lewat updateUser (whitelist, aman dari injeksi nama kolom)
const KOLOM_USER_SEDERHANA = [
  'nama',
  'status',
  'gaya_bahasa',
  'terakhir_interaksi',
  'terakhir_rekap_mingguan',
  'jeda_sampai',
  'jeda_mulai',
  'terakhir_sapa_kendor',
  'terakhir_sapa_onboarding',
];

// Zona user dibaca dari profil_json; nilai rusak/tak dikenal dianggap WIB supaya pengingat tidak hilang
const SQL_ZONA_USER = `CASE
  WHEN json_valid(u.profil_json) AND json_extract(u.profil_json, '$.zona_waktu') IN ('WITA', 'WIT')
  THEN json_extract(u.profil_json, '$.zona_waktu')
  ELSE 'WIB'
END`;

// Penanda jeda tanpa batas waktu (berhenti sampai user minta lanjut)
const JEDA_TANPA_BATAS = '9999-12-31';
const GAYA_BAHASA_DEFAULT = 'Santai, hangat, sabar, dan suportif seperti teman yang paham kesehatan. Bahasa obrolan WA sehari-hari yang sopan, tidak baku, dan tidak menggurui (bukan bahasa buku/artikel atau "Anda").';

function parseJsonAman(str, fallback = null) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function buatKodeUndangan(nama) {
  const bersih = String(nama || 'USER')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6) || 'USER';
  const acak = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `HORE-${bersih}-${acak}`;
}

function buatDb(lokasiDb) {
  if (lokasiDb !== ':memory:') {
    fs.mkdirSync(path.dirname(lokasiDb), { recursive: true });
  }

  const db = new Database(lokasiDb);
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');

  const versiLama = db.pragma('user_version', { simple: true });
  if (lokasiDb !== ':memory:' && versiLama > 0 && versiLama < VERSI_SKEMA) {
    try {
      const folderBackup = path.join(path.dirname(lokasiDb), 'backups');
      fs.mkdirSync(folderBackup, { recursive: true });
      const tujuan = path.join(folderBackup, `sebelum-migrasi-v${VERSI_SKEMA}-${Date.now()}.db`);
      db.exec(`VACUUM INTO '${tujuan.replace(/'/g, "''")}'`);
    } catch (err) {
      console.error('Gagal mencadangkan DB sebelum migrasi:', err.message);
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      jid TEXT PRIMARY KEY,
      nama TEXT,
      status TEXT NOT NULL DEFAULT 'ONBOARDING',
      gaya_bahasa TEXT NOT NULL DEFAULT 'Santai, hangat, akrab, dan sopan seperti teman dekat yang paham kesehatan. Pakai bahasa obrolan WA sehari-hari (aku/kamu, bukan bahasa buku/artikel atau "Anda").',
      profil_json TEXT DEFAULT '{}',
      plan_json TEXT DEFAULT '{}',
      dibuat_pada TEXT NOT NULL,
      diperbarui_pada TEXT NOT NULL,
      terakhir_interaksi TEXT,
      terakhir_rekap_mingguan TEXT
    );

    CREATE TABLE IF NOT EXISTS jadwal_user (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_jid TEXT NOT NULL,
      nama_rutinitas TEXT NOT NULL,
      hari_pola TEXT NOT NULL DEFAULT 'setiap_hari',
      jam_wib TEXT NOT NULL,
      tipe TEXT NOT NULL DEFAULT 'PENGINGAT',
      konteks TEXT DEFAULT '',
      aktif INTEGER NOT NULL DEFAULT 1,
      terakhir_terkirim TEXT,
      FOREIGN KEY (user_jid) REFERENCES users(jid) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_jadwal_aktif_jam ON jadwal_user(aktif, jam_wib);
    CREATE INDEX IF NOT EXISTS idx_jadwal_user ON jadwal_user(user_jid);

    CREATE TABLE IF NOT EXISTS log_harian (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_jid TEXT NOT NULL,
      tanggal TEXT NOT NULL,
      kategori TEXT NOT NULL,
      ringkasan TEXT NOT NULL,
      data_json TEXT DEFAULT '{}',
      sumber TEXT NOT NULL DEFAULT 'teks',
      dibuat_pada TEXT NOT NULL,
      FOREIGN KEY (user_jid) REFERENCES users(jid) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_log_user_tanggal ON log_harian(user_jid, tanggal);

    CREATE TABLE IF NOT EXISTS team_hore (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kode_undangan TEXT NOT NULL UNIQUE,
      member_jid TEXT NOT NULL,
      supporter_jid TEXT,
      nama_supporter TEXT,
      hubungan TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING',
      batas_hari_kendor INTEGER NOT NULL DEFAULT 3,
      terakhir_alert_kendor TEXT,
      terakhir_update_mingguan TEXT,
      dibuat_pada TEXT NOT NULL,
      FOREIGN KEY (member_jid) REFERENCES users(jid) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_hore_member ON team_hore(member_jid, status);
    CREATE INDEX IF NOT EXISTS idx_hore_supporter ON team_hore(supporter_jid, status);

    CREATE TABLE IF NOT EXISTS chat_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jid TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      dibuat_pada TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_history_jid ON chat_history(jid, id);
    CREATE INDEX IF NOT EXISTS idx_history_waktu ON chat_history(dibuat_pada);
  `);

  // Migrasi aditif: tambahkan kolom baru ke DB lama tanpa menyentuh data yang ada
  for (const { tabel, kolom, tipe } of KOLOM_TAMBAHAN) {
    const sudahAda = db.prepare(`PRAGMA table_info(${tabel})`).all().some((c) => c.name === kolom);
    if (!sudahAda) db.exec(`ALTER TABLE ${tabel} ADD COLUMN ${kolom} ${tipe}`);
  }

  if (versiLama < VERSI_SKEMA) {
    db.pragma(`user_version = ${VERSI_SKEMA}`);
  }

  // ========== USERS ==========

  function formatUser(row) {
    if (!row) return null;
    return {
      ...row,
      profil: parseJsonAman(row.profil_json, {}),
      plan: parseJsonAman(row.plan_json, {}),
    };
  }

  function getUser(jid) {
    const row = db.prepare('SELECT * FROM users WHERE jid = ?').get(jid);
    return formatUser(row);
  }

  function pastikanUser(jid, namaDefault = null) {
    const ada = getUser(jid);
    if (ada) return ada;
    const sekarang = new Date().toISOString();
    db.prepare(`
      INSERT INTO users (jid, nama, status, gaya_bahasa, dibuat_pada, diperbarui_pada, terakhir_interaksi)
      VALUES (?, ?, 'ONBOARDING', ?, ?, ?, ?)
    `).run(jid, namaDefault, GAYA_BAHASA_DEFAULT, sekarang, sekarang, tanggalHariIniISO());
    return getUser(jid);
  }

  function updateUser(jid, fields) {
    const user = pastikanUser(jid);
    const set = { diperbarui_pada: new Date().toISOString() };
    for (const kolom of KOLOM_USER_SEDERHANA) {
      if (fields[kolom] !== undefined) set[kolom] = fields[kolom];
    }
    if (fields.profil !== undefined) set.profil_json = JSON.stringify({ ...user.profil, ...fields.profil });
    if (fields.plan !== undefined) set.plan_json = JSON.stringify(fields.plan);

    const kolomDiubah = Object.keys(set);
    db.prepare(`UPDATE users SET ${kolomDiubah.map((k) => `${k} = ?`).join(', ')} WHERE jid = ?`).run(
      ...kolomDiubah.map((k) => set[k]),
      jid,
    );
    return getUser(jid);
  }

  /**
   * Jeda pengingat & sapaan otomatis dari mulaiTanggal sampai sampaiTanggal (keduanya inklusif).
   * Tanpa sampaiTanggal = sampai user minta lanjut. mulaiTanggal di masa depan = jeda terjadwal.
   */
  function jedaPendampingan(jid, sampaiTanggal = JEDA_TANPA_BATAS, mulaiTanggal = tanggalHariIniISO()) {
    return updateUser(jid, { jeda_mulai: mulaiTanggal, jeda_sampai: sampaiTanggal });
  }

  /**
   * Akhiri (atau batalkan) jeda. jeda_sampai diisi kemarin (bukan dikosongkan) supaya hitungan "kendor" dimulai dari sekarang.
   */
  function lanjutkanPendampingan(jid) {
    return updateUser(jid, { jeda_mulai: null, jeda_sampai: tanggalMundurISO(1) });
  }

  function sentuhInteraksi(jid, tanggal = tanggalHariIniISO()) {
    db.prepare('UPDATE users SET terakhir_interaksi = ? WHERE jid = ?').run(tanggal, jid);
  }

  function listUserAktif() {
    return db.prepare("SELECT * FROM users WHERE status = 'AKTIF'").all().map(formatUser);
  }

  function listUserOnboardingBelumDisapa() {
    return db
      .prepare("SELECT * FROM users WHERE status = 'ONBOARDING' AND terakhir_sapa_onboarding IS NULL")
      .all()
      .map(formatUser);
  }

  /**
   * Jadwal yang jamnya sudah lewat saat dibuat baru mulai besok (tidak langsung "disusulkan" scheduler).
   */
  function penandaTerlewatHariIni(userJid, jam, sekarang = new Date()) {
    const zona = zonaUser(getUser(userJid));
    return jam < jamMenitLokal(sekarang, zona) ? tanggalISO(sekarang, zona) : null;
  }

  // ========== JADWAL USER ==========

  function getJadwalUser(userJid, hanyaAktif = true) {
    const sql = hanyaAktif
      ? 'SELECT * FROM jadwal_user WHERE user_jid = ? AND aktif = 1 ORDER BY jam_wib ASC, id ASC'
      : 'SELECT * FROM jadwal_user WHERE user_jid = ? ORDER BY jam_wib ASC, id ASC';
    return db.prepare(sql).all(userJid);
  }

  function gantiSemuaJadwalUser(userJid, daftarJadwal) {
    const tx = db.transaction((items) => {
      db.prepare('DELETE FROM jadwal_user WHERE user_jid = ?').run(userJid);
      const insert = db.prepare(`
        INSERT INTO jadwal_user (user_jid, nama_rutinitas, hari_pola, jam_wib, tipe, konteks, aktif, terakhir_terkirim)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?)
      `);
      for (const item of items) {
        const jam = normalisasiJam(item.jam_wib || item.jam);
        const hariPola = normalisasiHariPola(item.hari_pola ?? item.hari);
        if (!jam || !hariPola) continue;
        insert.run(
          userJid,
          String(item.nama_rutinitas || item.nama || 'Rutinitas Sehat').trim(),
          hariPola,
          jam,
          String(item.tipe || 'PENGINGAT').toUpperCase() === 'CHECKIN' ? 'CHECKIN' : 'PENGINGAT',
          String(item.konteks || '').trim(),
          penandaTerlewatHariIni(userJid, jam),
        );
      }
    });
    tx(daftarJadwal || []);
    return getJadwalUser(userJid);
  }

  function tambahJadwalUser(userJid, item) {
    const jam = normalisasiJam(item.jam_wib || item.jam);
    if (!jam) {
      throw new Error(`Format jam tidak valid: ${item.jam_wib || item.jam}. Pakai format 24 jam HH:MM, misal 06:30 atau 20:00.`);
    }
    const hariPola = normalisasiHariPola(item.hari_pola ?? item.hari);
    if (!hariPola) {
      throw new Error(`Pola hari tidak dikenali: ${item.hari_pola}. Pakai setiap_hari, hari_kerja, akhir_pekan, atau daftar hari seperti senin,rabu,jumat.`);
    }
    const info = db.prepare(`
      INSERT INTO jadwal_user (user_jid, nama_rutinitas, hari_pola, jam_wib, tipe, konteks, aktif, terakhir_terkirim)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      userJid,
      String(item.nama_rutinitas || item.nama || 'Rutinitas Sehat').trim(),
      hariPola,
      jam,
      String(item.tipe || 'PENGINGAT').toUpperCase() === 'CHECKIN' ? 'CHECKIN' : 'PENGINGAT',
      String(item.konteks || '').trim(),
      penandaTerlewatHariIni(userJid, jam),
    );
    return db.prepare('SELECT * FROM jadwal_user WHERE id = ?').get(info.lastInsertRowid);
  }

  function hapusJadwalUser(userJid, jadwalId) {
    const info = db.prepare('DELETE FROM jadwal_user WHERE id = ? AND user_jid = ?').run(jadwalId, userJid);
    return info.changes > 0;
  }

  /**
   * Jadwal user di zona tertentu yang jamnya jatuh di rentang [jamAwal, jamAkhir] dan belum terkirim hari itu.
   * Rentang dipakai untuk menyusulkan pengingat yang terlewat (misal bot sempat restart).
   */
  function getJadwalJatuhTempo(jamAkhir, tanggalHariIni, { jamAwal = jamAkhir, zona = 'WIB' } = {}) {
    return db.prepare(`
      SELECT j.*, u.nama AS user_nama, u.gaya_bahasa, u.status AS user_status
      FROM jadwal_user j
      JOIN users u ON u.jid = j.user_jid
      WHERE j.aktif = 1
        AND u.status = 'AKTIF'
        AND (u.jeda_sampai IS NULL OR u.jeda_sampai < ? OR (u.jeda_mulai IS NOT NULL AND u.jeda_mulai > ?))
        AND ${SQL_ZONA_USER} = ?
        AND j.jam_wib >= ? AND j.jam_wib <= ?
        AND (j.terakhir_terkirim IS NULL OR j.terakhir_terkirim != ?)
      ORDER BY j.jam_wib ASC, j.id ASC
    `).all(tanggalHariIni, tanggalHariIni, zona, jamAwal, jamAkhir, tanggalHariIni);
  }

  function tandaiJadwalTerkirim(jadwalId, tanggalHariIni) {
    db.prepare('UPDATE jadwal_user SET terakhir_terkirim = ? WHERE id = ?').run(tanggalHariIni, jadwalId);
  }

  // ========== LOG HARIAN ==========

  function catatLogHarian(userJid, { tanggal, kategori, ringkasan, data, sumber }) {
    const tgl = tanggal || tanggalHariIniISO();
    const sekarang = new Date().toISOString();
    const kategoriBersih = String(kategori || 'checkin').toLowerCase().trim();
    const ringkasanBersih = String(ringkasan || '').trim();

    // Cegah log dobel: laporan yang sama (tanggal + kategori + ringkasan) tidak dicatat dua kali
    const kembar = db.prepare(`
      SELECT id FROM log_harian
      WHERE user_jid = ? AND tanggal = ? AND kategori = ? AND LOWER(TRIM(ringkasan)) = LOWER(?)
      LIMIT 1
    `).get(userJid, tgl, kategoriBersih, ringkasanBersih);
    if (kembar) {
      return { ...getLogById(kembar.id), duplikat: true };
    }

    const info = db.prepare(`
      INSERT INTO log_harian (user_jid, tanggal, kategori, ringkasan, data_json, sumber, dibuat_pada)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      userJid,
      tgl,
      kategoriBersih,
      ringkasanBersih,
      JSON.stringify(data || {}),
      String(sumber || 'teks').toLowerCase().trim(),
      sekarang,
    );
    sentuhInteraksi(userJid, tgl);
    return getLogById(info.lastInsertRowid);
  }

  function getLogById(id) {
    const row = db.prepare('SELECT * FROM log_harian WHERE id = ?').get(id);
    if (!row) return null;
    return { ...row, data: parseJsonAman(row.data_json, {}) };
  }

  /**
   * Hapus satu log milik user (dicek kepemilikannya). Mengembalikan log yang terhapus, atau null.
   */
  function hapusLog(userJid, logId) {
    const log = getLogById(logId);
    if (log?.user_jid !== userJid) return null;
    db.prepare('DELETE FROM log_harian WHERE id = ? AND user_jid = ?').run(logId, userJid);
    return log;
  }

  /**
   * Koreksi satu log milik user. Field yang tidak dikirim tetap; data di-merge.
   */
  function ubahLog(userJid, logId, { tanggal, kategori, ringkasan, data } = {}) {
    const log = getLogById(logId);
    if (log?.user_jid !== userJid) return null;
    const ringkasanBaru = ringkasan !== undefined ? String(ringkasan).trim() : log.ringkasan;
    db.prepare(`
      UPDATE log_harian SET tanggal = ?, kategori = ?, ringkasan = ?, data_json = ?
      WHERE id = ? AND user_jid = ?
    `).run(
      tanggal || log.tanggal,
      kategori ? String(kategori).toLowerCase().trim() : log.kategori,
      ringkasanBaru || log.ringkasan,
      JSON.stringify({ ...log.data, ...(data || {}) }),
      logId,
      userJid,
    );
    return getLogById(logId);
  }

  function getLogRentang(userJid, jumlahHari = 7, sampaiTanggal = tanggalHariIniISO()) {
    const dariTanggal = tanggalMundurISO(Math.max(0, jumlahHari - 1), new Date(`${sampaiTanggal}T12:00:00+07:00`));
    const rows = db.prepare(`
      SELECT * FROM log_harian
      WHERE user_jid = ? AND tanggal >= ? AND tanggal <= ?
      ORDER BY tanggal DESC, id DESC
    `).all(userJid, dariTanggal, sampaiTanggal);
    return rows.map((r) => ({ ...r, data: parseJsonAman(r.data_json, {}) }));
  }

  function getTanggalLogTerakhir(userJid) {
    const row = db.prepare('SELECT MAX(tanggal) AS tgl FROM log_harian WHERE user_jid = ?').get(userJid);
    return row?.tgl || null;
  }

  function hitungRingkasanKonsistensi(userJid, jumlahHari = 7, sampaiTanggal = tanggalHariIniISO()) {
    const logs = getLogRentang(userJid, jumlahHari, sampaiTanggal);
    // Hari izin (sakit/berhalangan) bukan hari aktif, tapi tetap dihitung terpisah
    const hariAktif = new Set(logs.filter((l) => l.kategori !== 'izin').map((l) => l.tanggal));
    const hariIzin = new Set(logs.filter((l) => l.kategori === 'izin' && !hariAktif.has(l.tanggal)).map((l) => l.tanggal));
    const perKategori = {};
    for (const l of logs) {
      perKategori[l.kategori] = (perKategori[l.kategori] || 0) + 1;
    }
    return {
      jumlahHari,
      hariTercatat: hariAktif.size,
      hariIzin: hariIzin.size,
      totalLog: logs.length,
      perKategori,
      tanggalTerakhir: getTanggalLogTerakhir(userJid),
    };
  }

  // ========== TEAM HORE ==========

  /**
   * Satu undangan per member yang bisa diteruskan ke banyak orang. Barisnya tetap PENDING tanpa supporter_jid;
   * setiap orang yang bergabung mendapat barisnya sendiri (lihat aktivasiTeamHore).
   */
  function buatUndanganTeamHore(memberJid, { batasHariKendor = 3 } = {}) {
    const user = pastikanUser(memberJid);
    const ada = db
      .prepare("SELECT * FROM team_hore WHERE member_jid = ? AND supporter_jid IS NULL AND status = 'PENDING' ORDER BY id DESC LIMIT 1")
      .get(memberJid);
    if (ada) return ada;

    let kode = buatKodeUndangan(user.nama);
    while (db.prepare('SELECT 1 FROM team_hore WHERE kode_undangan = ?').get(kode)) {
      kode = buatKodeUndangan(user.nama);
    }
    const info = db.prepare(`
      INSERT INTO team_hore (kode_undangan, member_jid, status, batas_hari_kendor, dibuat_pada)
      VALUES (?, ?, 'PENDING', ?, ?)
    `).run(kode, memberJid, batasHariKendor, new Date().toISOString());
    return db.prepare('SELECT * FROM team_hore WHERE id = ?').get(info.lastInsertRowid);
  }

  /**
   * Gabungkan satu orang ke Team Hore lewat kode undangan. Orang lain yang sudah bergabung tidak tergeser.
   * `sudahAktif: true` kalau orang ini memang sudah terdaftar (link diklik ulang).
   */
  function aktivasiTeamHore(kodeUndangan, supporterJid, namaSupporter = null) {
    const kode = String(kodeUndangan || '').trim().toUpperCase();
    const undangan = db.prepare('SELECT * FROM team_hore WHERE kode_undangan = ?').get(kode);
    if (!undangan) return { ok: false, alasan: 'KODE_TIDAK_DITEMUKAN' };
    if (undangan.member_jid === supporterJid) return { ok: false, alasan: 'DIRI_SENDIRI' };

    const member = getUser(undangan.member_jid);
    const lama = db
      .prepare("SELECT * FROM team_hore WHERE member_jid = ? AND supporter_jid = ? ORDER BY (status = 'AKTIF') DESC, id DESC LIMIT 1")
      .get(undangan.member_jid, supporterJid);
    if (lama?.status === 'AKTIF') return { ok: true, sudahAktif: true, relasi: lama, member };
    if (undangan.status === 'NONAKTIF') return { ok: false, alasan: 'SUDAH_NONAKTIF' };

    let id = lama?.id;
    if (id) {
      db.prepare(`
        UPDATE team_hore
        SET status = 'AKTIF', nama_supporter = COALESCE(?, nama_supporter), terakhir_alert_kendor = NULL, jumlah_alert_kendor = 0
        WHERE id = ?
      `).run(namaSupporter, id);
    } else {
      // Kode turunan (berisi "/") hanya untuk memenuhi UNIQUE, tidak pernah dikirim ke siapa pun
      id = db.prepare(`
        INSERT INTO team_hore (kode_undangan, member_jid, supporter_jid, nama_supporter, status, batas_hari_kendor, dibuat_pada)
        VALUES (?, ?, ?, ?, 'AKTIF', ?, ?)
      `).run(`${kode}/${crypto.randomUUID()}`, undangan.member_jid, supporterJid, namaSupporter, undangan.batas_hari_kendor, new Date().toISOString()).lastInsertRowid;
    }
    return { ok: true, sudahAktif: false, relasi: db.prepare('SELECT * FROM team_hore WHERE id = ?').get(id), member };
  }

  /**
   * Simpan nama & hubungan yang disebut supporter sendiri. Hubungan hanya mengisi relasi yang belum punya
   * (supporter bisa mendukung beberapa member); kalau semua sudah terisi, dianggap koreksi relasi terbaru.
   */
  function setDataSupporter(supporterJid, { nama = null, hubungan = null } = {}) {
    if (nama) {
      db.prepare("UPDATE team_hore SET nama_supporter = ? WHERE supporter_jid = ? AND status = 'AKTIF'").run(nama, supporterJid);
    }
    if (hubungan) {
      const aktif = getMemberYangDidukung(supporterJid);
      const kosong = aktif.filter((r) => !r.hubungan);
      const target = kosong.length > 0 ? kosong : aktif.slice(-1);
      for (const r of target) db.prepare('UPDATE team_hore SET hubungan = ? WHERE id = ?').run(hubungan, r.id);
    }
    return getMemberYangDidukung(supporterJid);
  }

  /**
   * Orang-orang yang benar-benar sudah bergabung (undangan yang belum diklik tidak ikut).
   */
  function getTeamHoreMember(memberJid) {
    return db.prepare(`
      SELECT * FROM team_hore
      WHERE member_jid = ? AND supporter_jid IS NOT NULL AND status = 'AKTIF'
      ORDER BY id DESC
    `).all(memberJid);
  }

  function getMemberYangDidukung(supporterJid) {
    return db.prepare(`
      SELECT th.*, u.nama AS member_nama, u.status AS member_status
      FROM team_hore th
      JOIN users u ON u.jid = th.member_jid
      WHERE th.supporter_jid = ? AND th.status = 'AKTIF'
      ORDER BY th.id ASC
    `).all(supporterJid);
  }

  /**
   * Kalau member yang mengeluarkan, link undangan lamanya ikut dimatikan supaya orang itu tidak bisa masuk lagi
   * (undangan berikutnya otomatis memakai kode baru). Supporter yang berhenti sendiri boleh bergabung lagi.
   */
  function nonaktifkanTeamHore(id, requesterJid) {
    const info = db.prepare(`
      UPDATE team_hore
      SET status = 'NONAKTIF'
      WHERE id = ? AND supporter_jid IS NOT NULL AND (member_jid = ? OR supporter_jid = ?)
    `).run(id, requesterJid, requesterJid);
    if (info.changes === 0) return false;
    db.prepare(`
      UPDATE team_hore SET status = 'NONAKTIF'
      WHERE member_jid = ? AND supporter_jid IS NULL AND status = 'PENDING'
        AND member_jid = (SELECT member_jid FROM team_hore WHERE id = ?)
    `).run(requesterJid, id);
    return true;
  }

  function listRelasiTeamHoreAktif() {
    return db.prepare(`
      SELECT th.*, u.nama AS member_nama, u.status AS member_status, u.dibuat_pada AS member_dibuat_pada,
             u.jeda_sampai AS member_jeda_sampai, u.jeda_mulai AS member_jeda_mulai,
             u.terakhir_interaksi AS member_terakhir_interaksi
      FROM team_hore th
      JOIN users u ON u.jid = th.member_jid
      WHERE th.status = 'AKTIF' AND u.status = 'AKTIF' AND th.supporter_jid IS NOT NULL
    `).all();
  }

  function tandaiAlertKendorTerkirim(teamHoreId, tanggal = tanggalHariIniISO(), jumlah = 1) {
    db.prepare('UPDATE team_hore SET terakhir_alert_kendor = ?, jumlah_alert_kendor = ? WHERE id = ?').run(tanggal, jumlah, teamHoreId);
  }

  function tandaiUpdateMingguanHoreTerkirim(teamHoreId, tanggal = tanggalHariIniISO()) {
    db.prepare('UPDATE team_hore SET terakhir_update_mingguan = ? WHERE id = ?').run(tanggal, teamHoreId);
  }

  // ========== CHAT HISTORY ==========

  function tambahHistory(jid, role, content) {
    if (!content) return;
    db.prepare(`
      INSERT INTO chat_history (jid, role, content, dibuat_pada)
      VALUES (?, ?, ?, ?)
    `).run(jid, role, String(content), new Date().toISOString());
  }

  function getHistory(jid, limit = 20) {
    const rows = db.prepare(`
      SELECT role, content FROM chat_history
      WHERE jid = ?
      ORDER BY id DESC
      LIMIT ?
    `).all(jid, limit);
    return rows.reverse();
  }

  /**
   * Waktu (ISO) pesan terakhir, bisa dibatasi ke 'user' atau 'assistant'. Null kalau belum pernah ada.
   */
  function getWaktuPesanTerakhir(jid, role = null) {
    return db.prepare('SELECT MAX(dibuat_pada) AS waktu FROM chat_history WHERE jid = ? AND (? IS NULL OR role = ?)').get(jid, role, role).waktu;
  }

  /**
   * User yang pesan terakhirnya jatuh di antara dua waktu ISO, artinya obrolannya baru saja selesai.
   */
  function listObrolanBaruSelesai(dari, sampai) {
    return db
      .prepare("SELECT jid FROM chat_history WHERE role = 'user' AND dibuat_pada >= ? GROUP BY jid HAVING MAX(dibuat_pada) <= ?")
      .all(dari, sampai)
      .map((r) => r.jid);
  }

  /**
   * Berapa orang yang sudah menerima info promo di tanggal itu.
   */
  function hitungPromoTerkirim(tanggal) {
    return db.prepare("SELECT COUNT(*) AS jumlah FROM users WHERE json_extract(profil_json, '$._promo_terakhir') = ?").get(tanggal).jumlah;
  }

  function resetHistory(jid) {
    db.prepare('DELETE FROM chat_history WHERE jid = ?').run(jid);
  }

  function hapusUser(jid) {
    const tx = db.transaction((targetJid) => {
      db.prepare('DELETE FROM chat_history WHERE jid = ?').run(targetJid);
      db.prepare('DELETE FROM team_hore WHERE supporter_jid = ?').run(targetJid);
      db.prepare('DELETE FROM users WHERE jid = ?').run(targetJid);
    });
    tx(jid);
  }

  function close() {
    db.close();
  }

  return {
    db,
    close,
    getUser,
    pastikanUser,
    updateUser,
    jedaPendampingan,
    lanjutkanPendampingan,
    sentuhInteraksi,
    listUserAktif,
    listUserOnboardingBelumDisapa,
    getJadwalUser,
    gantiSemuaJadwalUser,
    tambahJadwalUser,
    hapusJadwalUser,
    getJadwalJatuhTempo,
    tandaiJadwalTerkirim,
    catatLogHarian,
    getLogById,
    hapusLog,
    ubahLog,
    getLogRentang,
    getTanggalLogTerakhir,
    hitungRingkasanKonsistensi,
    buatUndanganTeamHore,
    aktivasiTeamHore,
    setDataSupporter,
    getTeamHoreMember,
    getMemberYangDidukung,
    nonaktifkanTeamHore,
    listRelasiTeamHoreAktif,
    tandaiAlertKendorTerkirim,
    tandaiUpdateMingguanHoreTerkirim,
    tambahHistory,
    getHistory,
    getWaktuPesanTerakhir,
    listObrolanBaruSelesai,
    hitungPromoTerkirim,
    resetHistory,
    hapusUser,
  };
}

/**
 * True kalau user sedang menjeda pendampingan pada tanggal tersebut (jeda_mulai & jeda_sampai inklusif).
 */
function sedangJeda(user, tanggal = tanggalHariIniISO()) {
  if (!user?.jeda_sampai || user.jeda_sampai < tanggal) return false;
  return !user.jeda_mulai || user.jeda_mulai <= tanggal;
}

/**
 * True kalau user punya jeda yang baru akan mulai setelah tanggal tersebut.
 */
function jedaTerjadwal(user, tanggal = tanggalHariIniISO()) {
  return Boolean(user?.jeda_mulai && user.jeda_mulai > tanggal && user.jeda_sampai >= user.jeda_mulai);
}

module.exports = { buatDb, buatKodeUndangan, sedangJeda, jedaTerjadwal, GAYA_BAHASA_DEFAULT, JEDA_TANPA_BATAS };
