const test = require('node:test');
const assert = require('node:assert/strict');

const { normalisasiJam, cocokHari, selisihHariISO } = require('../src/waktu');
const { buatDb, GAYA_BAHASA_DEFAULT } = require('../src/db');
const { buatAgent, pecahBubble, rapikanJawaban, tentukanTahapOnboarding } = require('../src/agent');
const { buatScheduler } = require('../src/scheduler');

test('waktu: normalisasiJam, cocokHari, dan selisihHariISO', () => {
  assert.equal(normalisasiJam('6:30'), '06:30');
  assert.equal(normalisasiJam('20.05'), '20:05');
  assert.equal(normalisasiJam('25:00'), null);

  assert.equal(cocokHari('setiap_hari', 'minggu'), true);
  assert.equal(cocokHari('hari_kerja', 'senin'), true);
  assert.equal(cocokHari('hari_kerja', 'sabtu'), false);
  assert.equal(cocokHari('akhir_pekan', 'minggu'), true);
  assert.equal(cocokHari('senin,rabu,jumat', 'rabu'), true);
  assert.equal(cocokHari('senin,rabu,jumat', 'kamis'), false);

  assert.equal(selisihHariISO('2026-12-10', '2026-12-13'), 3);
});

test('waktu: normalisasiJam menerima format jam alami dari obrolan', () => {
  assert.equal(normalisasiJam('07:00 WIB'), '07:00');
  assert.equal(normalisasiJam('19:30:00'), '19:30');
  assert.equal(normalisasiJam('7 pagi'), '07:00');
  assert.equal(normalisasiJam('jam 10 malam'), '22:00');
  assert.equal(normalisasiJam('7.30 pagi'), '07:30');
  assert.equal(normalisasiJam('3 sore'), '15:00');
  assert.equal(normalisasiJam('1 siang'), '13:00');
  assert.equal(normalisasiJam('11 siang'), '11:00');
  assert.equal(normalisasiJam('12 malam'), '00:00');
  assert.equal(normalisasiJam('pukul 05.15'), '05:15');
  assert.equal(normalisasiJam('7'), null); // ambigu pagi/malam
  assert.equal(normalisasiJam('besok pagi'), null);
});

test('waktu: normalisasiHariPola dan cocokHari mengerti variasi penulisan hari', () => {
  const { normalisasiHariPola } = require('../src/waktu');
  assert.equal(normalisasiHariPola("senin,jum'at"), 'senin,jumat');
  assert.equal(normalisasiHariPola('Senin & Rabu'), 'senin,rabu');
  assert.equal(normalisasiHariPola('senin-jumat'), 'hari_kerja');
  assert.equal(normalisasiHariPola('Senin s/d Rabu'), 'senin,selasa,rabu');
  assert.equal(normalisasiHariPola('jumat sampai senin'), 'senin,jumat,sabtu,minggu');
  assert.equal(normalisasiHariPola('tiap hari'), 'setiap_hari');
  assert.equal(normalisasiHariPola('setiap_hari'), 'setiap_hari');
  assert.equal(normalisasiHariPola('weekend'), 'akhir_pekan');
  assert.equal(normalisasiHariPola('sabtu dan minggu'), 'akhir_pekan');
  assert.equal(normalisasiHariPola('ahad'), 'minggu');
  assert.equal(normalisasiHariPola('kalau sempat'), null);

  assert.equal(cocokHari("senin,jum'at", 'jumat'), true);
  assert.equal(cocokHari('senin-jumat', 'rabu'), true);
  assert.equal(cocokHari('tiap hari', 'rabu'), true);
  assert.equal(cocokHari('ahad', 'minggu'), true);
  assert.equal(cocokHari('kalau sempat', 'minggu'), false);
});

test('tools: simpan_plan_user menolak jadwal tak valid tanpa menyimpan sebagian', async () => {
  const store = buatDb(':memory:');
  const { buatEksekutorTools } = require('../src/tools');
  const tools = buatEksekutorTools(store);
  const jid = '628778@s.whatsapp.net';
  store.updateUser(jid, { profil: { jenis_kelamin: 'L', kondisi_fisik_dan_cedera: 'aman' } });

  const ditolak = await tools.simpan_plan_user(
    {
      ringkasan_plan: 'Jalan pagi & minum air',
      daftar_jadwal: [
        { nama_rutinitas: 'Jalan pagi', hari_pola: 'setiap_hari', jam_wib: '06:00' },
        { nama_rutinitas: 'Minum air', hari_pola: 'kalau sempat', jam_wib: '10:00' },
      ],
    },
    { jid },
  );
  assert.equal(ditolak.ok, false);
  assert.match(ditolak.error, /JADWAL_TIDAK_VALID/);
  assert.equal(store.getUser(jid).status, 'ONBOARDING');
  assert.equal(store.getJadwalUser(jid).length, 0);

  const diterima = await tools.simpan_plan_user(
    {
      ringkasan_plan: 'Jalan pagi & minum air',
      daftar_jadwal: [
        { nama_rutinitas: 'Jalan pagi', hari_pola: 'Senin-Jumat', jam_wib: '06:00 WIB' },
        { nama_rutinitas: 'Minum air', hari_pola: 'tiap hari', jam_wib: '10.00' },
        { nama_rutinitas: 'Tidur', hari_pola: 'setiap_hari', jam_wib: 'jam 10 malam' },
      ],
    },
    { jid },
  );
  assert.equal(diterima.ok, true);
  assert.equal(diterima.jumlah_jadwal, 3);
  const jadwal = store.getJadwalUser(jid);
  assert.deepEqual(jadwal.map((j) => [j.jam_wib, j.hari_pola]), [['06:00', 'hari_kerja'], ['10:00', 'setiap_hari'], ['22:00', 'setiap_hari']]);
  store.close();
});

test('tools: tambah_jadwal memberi pesan error yang bisa diperbaiki AI', async () => {
  const store = buatDb(':memory:');
  const { buatEksekutorTools } = require('../src/tools');
  const tools = buatEksekutorTools(store);
  const jid = '628779@s.whatsapp.net';
  store.pastikanUser(jid, 'Rina');
  const gagal = await tools.tambah_jadwal({ nama_rutinitas: 'Yoga', hari_pola: 'setiap_hari', jam_wib: 'pagi-pagi' }, { jid });
  assert.equal(gagal.ok, false);
  assert.match(gagal.error, /HH:MM/);
  const ok = await tools.tambah_jadwal({ nama_rutinitas: 'Yoga', hari_pola: 'sabtu, minggu', jam_wib: '7 pagi' }, { jid });
  assert.equal(ok.ok, true);
  assert.equal(ok.jadwal.hari_pola, 'akhir_pekan');
  store.close();
});

test('agent: sapaan pertama Vita dari Energi Sehat, sebut manfaat & privasi, lalu tanya panggilan', async () => {
  const store = buatDb(':memory:');
  const agent = buatAgent({
    store,
    llm: { panggilChat: async () => { throw new Error('tidak perlu panggil LLM untuk sapaan singkat pertama'); } },
  });

  const jid = '6280001@s.whatsapp.net';
  const balasan = await agent.prosesPesan({ jid, teks: 'p', namaPengirim: '~Budi 🔥' });
  assert.equal(balasan.length, 2);
  assert.match(balasan[0], /\*Vita\*, asisten AI dari \*Energi Sehat\*/);
  assert.match(balasan[0], /rencana ringan/);
  assert.match(balasan[1], /hapus data/i);
  assert.doesNotMatch(balasan.join(' '), /10.15 menit/);
  assert.match(balasan[1], /Mas Budi, Mbak Budi/);
  assert.equal(store.getHistory(jid).length, 2);

  // pushName hanya petunjuk, belum dipakai sebagai nama resmi
  const user = store.getUser(jid);
  assert.equal(user.nama, null);
  assert.equal(user.profil.nama_wa, 'Budi');
  store.close();
});

test('agent: bersihkan pushName WA jadi calon nama panggilan', () => {
  const { bersihkanNamaWa } = require('../src/agent');
  assert.equal(bersihkanNamaWa('~Mirza 🔥'), 'Mirza');
  assert.equal(bersihkanNamaWa('Mas Budi Santoso'), 'Budi');
  assert.equal(bersihkanNamaWa('Toko Berkah Jaya'), null);
  assert.equal(bersihkanNamaWa('🙂🙂'), null);
  assert.equal(bersihkanNamaWa(null), null);
});

test('tools: panggilan menurunkan nama & jenis kelamin, "Kak" tetap netral', () => {
  const { kumpulkanUpdateProfil } = require('../src/tools');
  assert.deepEqual(kumpulkanUpdateProfil({ panggilan: 'Mas Mirza' }), { profil: { panggilan: 'Mas Mirza', jenis_kelamin: 'L' }, nama: 'Mirza' });
  assert.deepEqual(kumpulkanUpdateProfil({ panggilan: 'Bu Rina' }), { profil: { panggilan: 'Bu Rina', jenis_kelamin: 'P' }, nama: 'Rina' });
  assert.deepEqual(kumpulkanUpdateProfil({ panggilan: 'Kak Dina' }), { profil: { panggilan: 'Kak Dina' }, nama: 'Dina' });
  // jenis kelamin eksplisit menang atas tebakan; nilai tak valid dibuang
  assert.equal(kumpulkanUpdateProfil({ panggilan: 'Kak Dina', jenis_kelamin: 'p' }).profil.jenis_kelamin, 'P');
  assert.equal(kumpulkanUpdateProfil({ jenis_kelamin: 'X' }).profil, undefined);
});

test('tools: safety gate jenis kelamin lolos kalau sudah jelas dari panggilan', async () => {
  const store = buatDb(':memory:');
  const { buatEksekutorTools } = require('../src/tools');
  const tools = buatEksekutorTools(store);
  const jid = '628780@s.whatsapp.net';
  store.updateUser(jid, { profil: { panggilan: 'Pak Joko', kondisi_fisik_dan_cedera: 'aman' } });
  const hasil = await tools.simpan_plan_user({ ringkasan_plan: 'Jalan sore', daftar_jadwal: [], tanpa_pengingat: true }, { jid });
  assert.equal(hasil.ok, true);
  assert.equal(store.getUser(jid).profil.jenis_kelamin, 'L');
  store.close();
});

test('persona: prompt memakai satu persona hangat, jujur soal AI, aturan medis, dan larang link', () => {
  const { buatPromptHarian, buatPromptGrillMe, buatPromptOnboarding, buatPromptPengingat } = require('../src/prompts');
  const user = { jid: 'x', nama: 'Rina', status: 'AKTIF', gaya_bahasa: GAYA_BAHASA_DEFAULT, profil: { panggilan: 'Bu Rina' }, plan: {} };
  const semua = [
    buatPromptHarian(user, [], [], []),
    buatPromptGrillMe({ ...user, status: 'ONBOARDING' }, false),
    buatPromptOnboarding({ ...user, status: 'ONBOARDING' }),
    buatPromptPengingat(user, { tipe: 'PENGINGAT', nama_rutinitas: 'Jalan pagi', jam_wib: '06:00' }),
  ];
  for (const p of semua) {
    assert.match(p, /hangat, sabar, suportif/);
    assert.match(p, /asisten AI/);
    assert.doesNotMatch(p, /personal trainer\b(?! yang galak)/i);
    assert.doesNotMatch(p, /—/);
  }
  assert.match(semua[0], /PANGGILAN: Bu Rina/);
  assert.match(semua[0], /Jangan menolak dengan alasan "aku bukan dokter"/);
  assert.match(semua[0], /Jangan pernah menulis link/);
});

test('format: link/URL karangan dibuang dari balasan AI', () => {
  assert.equal(rapikanJawaban('Baca di [artikel ini](https://alodokter.com/tensi-tinggi) ya.'), 'Baca di artikel ini ya.');
  assert.equal(rapikanJawaban('Cek https://ayosehat.kemkes.go.id/abc ya'), 'Cek ya');
});

test('keselamatan: tanda bahaya terdeteksi dan instruksi keselamatan ikut ke prompt', async () => {
  const { deteksiTandaBahaya } = require('../src/keselamatan');
  const kode = (t) => deteksiTandaBahaya(t).map((x) => x.kode);
  assert.deepEqual(kode('dadaku sakit kayak ditekan dari tadi'), ['NYERI_DADA']);
  assert.deepEqual(kode('tensi tadi 190/110'), ['TENSI_KRISIS']);
  assert.deepEqual(kode('tensi 130/85 aman kan'), []);
  assert.deepEqual(kode('gula darahku 62, lemes'), ['GULA_RENDAH']);
  assert.deepEqual(kode('makan gula 50 gram'), []);
  assert.deepEqual(kode('capek banget, pengen mati rasanya'), ['MENYAKITI_DIRI']);
  assert.deepEqual(kode('hp aku mau mati nih baterainya'), []);
  assert.deepEqual(kode('muka ayah mencong sebelah'), ['STROKE']);

  const store = buatDb(':memory:');
  const jid = '628781@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Rina', status: 'AKTIF' });
  let promptTerkirim = '';
  const agent = buatAgent({
    store,
    llm: {
      async panggilChat({ messages }) {
        promptTerkirim = messages[0].content;
        return { choices: [{ message: { role: 'assistant', content: 'Segera ke IGD ya.' } }] };
      },
    },
  });
  await agent.prosesPesan({ jid, teks: 'dadaku nyeri banget dari tadi' });
  assert.match(promptTerkirim, /PRIORITAS KESELAMATAN/);
  assert.match(promptTerkirim, /119/);

  await agent.prosesPesan({ jid, teks: 'tadi jalan pagi 20 menit' });
  assert.doesNotMatch(promptTerkirim, /PRIORITAS KESELAMATAN/);
  store.close();
});

test('agent: pecahBubble pisah paragraf jadi bubble WA dan gabung judul daftar', () => {
  const bubbles = pecahBubble('Paragraf satu.\n\nParagraf dua.\n\nJadwal:\n\n1. Pagi\n2. Sore');
  assert.deepEqual(bubbles, ['Paragraf satu.', 'Paragraf dua.\n\nJadwal:\n1. Pagi\n2. Sore']);
});

test('format: rentang angka tidak berubah jadi koma, judul markdown dibuang', () => {
  assert.equal(rapikanJawaban('Tensi normal itu 90–120 mmHg.'), 'Tensi normal itu 90-120 mmHg.');
  assert.equal(rapikanJawaban('Olahraga 3 – 4 kali seminggu'), 'Olahraga 3-4 kali seminggu');
  assert.equal(rapikanJawaban('Jadwalnya Senin–Jumat ya'), 'Jadwalnya Senin-Jumat ya');
  assert.equal(rapikanJawaban('Oke — kita mulai pelan'), 'Oke, kita mulai pelan');
  assert.equal(rapikanJawaban('Gula 70--140'), 'Gula 70-140');
  assert.equal(rapikanJawaban('### Tips\n**Minum** air'), 'Tips\n*Minum* air');
});

test('format: daftar poin berjarak baris kosong tetap 1 bubble dan jumlah bubble dibatasi', () => {
  const daftar = pecahBubble('Ini tipsnya:\n\n- Minum air\n\n- Jalan 10 menit\n\n- Tidur sebelum jam 23');
  assert.deepEqual(daftar, ['Ini tipsnya:\n- Minum air\n- Jalan 10 menit\n- Tidur sebelum jam 23']);

  // Maksimal 2 bubble, paragraf berlebih digabung merata (bukan ditumpuk semua di bubble terakhir)
  const banyak = pecahBubble('Satu.\n\nDua.\n\nTiga.\n\nEmpat.\n\nLima.\n\nEnam.');
  assert.deepEqual(banyak, ['Satu.\n\nDua.\n\nTiga.', 'Empat.\n\nLima.\n\nEnam.']);
  assert.deepEqual(pecahBubble('A.\n\nB.\n\nC.\n\nD. Gimana, sreg?'), ['A.\n\nB.', 'C.\n\nD. Gimana, sreg?']);
  assert.deepEqual(pecahBubble('A.\n\nB.\n\nC.', 1), ['A.\n\nB.\n\nC.']);
});

test('prompt: flag internal berawalan _ tidak bocor ke prompt', () => {
  const { buatPromptHarian, buatPromptGrillMe } = require('../src/prompts');
  const user = { nama: 'Rina', status: 'AKTIF', gaya_bahasa: 'santai', profil: { _sudah_refleksi: true, umur: 30 }, plan: {} };
  assert.doesNotMatch(buatPromptHarian(user, [], [], []), /_sudah_refleksi/);
  assert.doesNotMatch(buatPromptGrillMe({ ...user, status: 'ONBOARDING' }, false), /_sudah_refleksi/);
});

test('agent: 3 tahap onboarding (GRILL_ME -> REFLEKSI -> SUSUN_RENCANA)', () => {
  const userKurang = { profil: { kesibukan: 'kerja laptop', kondisi_fisik_dan_cedera: 'aman' } };
  assert.equal(tentukanTahapOnboarding(userKurang, [], 'kerja'), 'GRILL_ME');
  // Kenalan singkat: sapaan, nama, satu cerita, lalu di pesan ke-4 program ditawarkan walau profilnya belum lengkap
  const u = (...isi) => isi.map((content) => ({ role: 'user', content }));
  assert.equal(tentukanTahapOnboarding(userKurang, u('halo', 'Mirza'), 'pengen kurus'), 'GRILL_ME');
  assert.equal(tentukanTahapOnboarding(userKurang, u('halo', 'Mirza', 'pengen kurus'), 'kerja laptop'), 'REFLEKSI');
  // Belum ada bahan sama sekali: ditunggu sedikit lebih lama, tapi tidak selamanya
  assert.equal(tentukanTahapOnboarding({ profil: {} }, u('halo', 'Mirza', 'hehe'), 'iya'), 'GRILL_ME');
  assert.equal(tentukanTahapOnboarding({ profil: {} }, u('halo', 'Mirza', 'hehe', 'iya', 'oke'), 'sip'), 'REFLEKSI');

  const userLengkap = {
    profil: {
      kesibukan: 'kerja laptop',
      pola_makan_minum_tidur: 'tidur random',
      kondisi_fisik_dan_cedera: 'aman',
      sarana: ['tanpa alat'],
    },
  };
  assert.equal(tentukanTahapOnboarding(userLengkap, [], 'pules, random tidurnya'), 'REFLEKSI');

  const userSudahRefleksi = { profil: { ...userLengkap.profil, _sudah_refleksi: true } };
  assert.equal(tentukanTahapOnboarding(userSudahRefleksi, [], 'mau benahi jam tidur dulu'), 'SUSUN_RENCANA');

});

test('db: pastikanUser selalu mengisi GAYA_BAHASA_DEFAULT terbaru secara eksplisit', () => {
  const store = buatDb(':memory:');
  const u = store.pastikanUser('628888@s.whatsapp.net', 'Tes');
  assert.equal(u.gaya_bahasa, GAYA_BAHASA_DEFAULT);
  store.close();
});

test('tools: progressive profiling menyimpan umur, jenis_kelamin, dan detail bertahap tanpa menimpa data lama', async () => {
  const store = buatDb(':memory:');
  const { buatEksekutorTools, TOOLS_HARIAN } = require('../src/tools');
  const tools = buatEksekutorTools(store);
  const jid = '628889@s.whatsapp.net';

  assert.ok(TOOLS_HARIAN.some((t) => t.function.name === 'perbarui_profil_user'));

  await tools.simpan_profil_sementara(
    { nama: 'Hadi', umur: 38, jenis_kelamin: 'L', kesibukan: 'Kerja kantoran' },
    { jid },
  );

  // Di interaksi harian selanjutnya, bot melengkapi domisili, status_keluarga, dan kuliner daerah secara diam-diam
  await tools.perbarui_profil_user(
    { domisili: 'Depok', pekerjaan_dan_lokasi_kerja: 'Kantor di Jakarta Selatan', status_keluarga: 'menikah, 2 anak', kuliner_daerah: 'Sering masakan Jawa yang manis' },
    { jid },
  );

  const u = store.getUser(jid);
  assert.equal(u.nama, 'Hadi');
  assert.equal(u.profil.umur, 38);
  assert.equal(u.profil.jenis_kelamin, 'L');
  assert.equal(u.profil.kesibukan, 'Kerja kantoran');
  assert.equal(u.profil.domisili, 'Depok');
  assert.equal(u.profil.status_keluarga, 'menikah, 2 anak');
  assert.equal(u.profil.kuliner_daerah, 'Sering masakan Jawa yang manis');
  store.close();
});

test('agent: onboarding pakai model smart, kunci plan, lalu harian pakai model cheap', async () => {
  const store = buatDb(':memory:');
  const tierDipakai = [];
  let panggilan = 0;

  const mockLlm = {
    async panggilChat({ tier }) {
      tierDipakai.push(tier);
      panggilan++;

      // Giliran 1 (onboarding): AI panggil simpan_plan_user
      if (panggilan === 1) {
        return {
          choices: [
            {
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: 'tc_1',
                    type: 'function',
                    function: {
                      name: 'simpan_plan_user',
                      arguments: JSON.stringify({
                        nama: 'Andi',
                        jenis_kelamin: 'L',
                        gaya_bahasa: 'Bahasa Jawa santai',
                        kondisi_fisik_dan_cedera: 'Tidak ada cedera lutut atau keluhan medis khusus',
                        ringkasan_plan: 'Jalan pagi 20 menit dan jaga makan malam sebelum jam 19.00',
                        detail_latihan: {
                          jenis: 'Jalan kaki santai',
                          takaran: '20 menit (~1,5 km)',
                          teknik_dan_pemanasan: 'Pemanasan engkel & lutut 2 menit, ritme talk test',
                          plan_b: 'Peregangan 5 menit di rumah jika hujan',
                        },
                        kebiasaan_pendukung: ['Minum 1 gelas air putih setelah jalan'],
                        catatan_keamanan: 'Hentikan jika lutut atau dada terasa nyeri',
                        target_utama: ['Turun BB 5 kg'],
                        metrik_pantauan: ['olahraga', 'makanan'],
                        daftar_jadwal: [
                          { nama_rutinitas: 'Jalan pagi', hari_pola: 'setiap_hari', jam_wib: '06:30', tipe: 'PENGINGAT' },
                          { nama_rutinitas: 'Check-in malam', hari_pola: 'setiap_hari', jam_wib: '20:00', tipe: 'CHECKIN' },
                        ],
                      }),
                    },
                  },
                ],
              },
            },
          ],
        };
      }

      if (panggilan === 2) {
        return {
          choices: [{ message: { role: 'assistant', content: 'Siap Mas Andi, plan dan jadwal wis dikunci!' } }],
        };
      }

      // Giliran 2 (harian): AI panggil catat_log_harian
      if (panggilan === 3) {
        return {
          choices: [
            {
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: 'tc_2',
                    type: 'function',
                    function: {
                      name: 'catat_log_harian',
                      arguments: JSON.stringify({
                        kategori: 'olahraga',
                        ringkasan: 'Jalan pagi 25 menit',
                        data: { durasi_menit: 25 },
                      }),
                    },
                  },
                ],
              },
            },
          ],
        };
      }

      return {
        choices: [{ message: { role: 'assistant', content: 'Mantap Mas Andi, jalan pagi 25 menit sudah tercatat!' } }],
      };
    },
  };

  const agent = buatAgent({ store, llm: mockLlm });
  const jid = '628111@s.whatsapp.net';

  const balasan1 = await agent.prosesPesan({ jid, teks: 'Setuju, kunci aja plannya' });
  assert.match(balasan1[0], /^📋 \*Rencana/); // kartu ringkasan rencana dikirim duluan
  assert.match(balasan1[1], /Andi/);
  assert.equal(tierDipakai[0], 'smart');
  assert.equal(store.getUser(jid).status, 'AKTIF');
  assert.equal(store.getUser(jid).gaya_bahasa, 'Bahasa Jawa santai');
  assert.equal(store.getJadwalUser(jid).length, 2);

  const balasan2 = await agent.prosesPesan({ jid, teks: 'Tadi udah jalan pagi 25 menit' });
  assert.match(balasan2[0], /tercatat/);
  assert.equal(tierDipakai[2], 'cheap');
  assert.equal(store.getLogRentang(jid, 7).length, 1);

  store.close();
});

test('tools: safety gate menolak simpan_plan_user jika jenis_kelamin atau kondisi fisik/cedera belum digali', async () => {
  const store = buatDb(':memory:');
  const { buatEksekutorTools } = require('../src/tools');
  const tools = buatEksekutorTools(store);
  const jid = '628777@s.whatsapp.net';

  // 1. Belum ada jenis_kelamin -> ditolak
  const ditolakGender = await tools.simpan_plan_user(
    {
      ringkasan_plan: 'Jalan pagi 15 menit',
      kondisi_fisik_dan_cedera: 'Aman',
      daftar_jadwal: [{ nama_rutinitas: 'Jalan pagi', hari_pola: 'setiap_hari', jam_wib: '07:00' }],
    },
    { jid },
  );
  assert.equal(ditolakGender.ok, false);
  assert.match(ditolakGender.error, /BELUM_JENIS_KELAMIN/);

  // 2. Jenis kelamin ada, tapi belum ada kondisi fisik -> ditolak
  await tools.simpan_profil_sementara({ jenis_kelamin: 'L' }, { jid });
  const ditolakFisik = await tools.simpan_plan_user(
    {
      ringkasan_plan: 'Jalan pagi 15 menit',
      daftar_jadwal: [{ nama_rutinitas: 'Jalan pagi', hari_pola: 'setiap_hari', jam_wib: '07:00' }],
    },
    { jid },
  );
  assert.equal(ditolakFisik.ok, false);
  assert.match(ditolakFisik.error, /BELUM_SCREENING_FISIK/);
  assert.equal(store.getUser(jid).status, 'ONBOARDING');

  // 3. Setelah keduanya disimpan -> boleh simpan plan
  await tools.simpan_profil_sementara({ kondisi_fisik_dan_cedera: 'Lutut kanan kadang ngilu kalau lari' }, { jid });
  const diterima = await tools.simpan_plan_user(
    {
      ringkasan_plan: 'Latihan duduk upper-body 10 menit',
      daftar_jadwal: [{ nama_rutinitas: 'Latihan ringan', hari_pola: 'setiap_hari', jam_wib: '07:00' }],
    },
    { jid },
  );
  assert.equal(diterima.ok, true);
  assert.equal(store.getUser(jid).status, 'AKTIF');
  assert.equal(store.getUser(jid).profil.jenis_kelamin, 'L');
  store.close();
});

test('agent: pengaman anti-klaim palsu menegur AI jika belum panggil tool pencatat', async () => {
  const store = buatDb(':memory:');
  const jid = '628222@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Rina', status: 'AKTIF' });

  let panggilan = 0;
  const mockLlm = {
    async panggilChat() {
      panggilan++;
      if (panggilan === 1) {
        // Klaim palsu tanpa tool call
        return { choices: [{ message: { role: 'assistant', content: 'Oke Rina, makan siangmu sudah dicatat ya!' } }] };
      }
      if (panggilan === 2) {
        // Setelah ditegur, baru panggil tool
        return {
          choices: [
            {
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: 'tc_fix',
                    type: 'function',
                    function: {
                      name: 'catat_log_harian',
                      arguments: JSON.stringify({ kategori: 'makanan', ringkasan: 'Salad ayam ~400 kkal', data: { kalori: 400 } }),
                    },
                  },
                ],
              },
            },
          ],
        };
      }
      return { choices: [{ message: { role: 'assistant', content: 'Sudah dicatat ya Rina, salad ayam sekitar 400 kkal.' } }] };
    },
  };

  const agent = buatAgent({ store, llm: mockLlm });
  const balasan = await agent.prosesPesan({ jid, teks: 'Barusan makan salad ayam sekitar 400 kkal' });

  assert.equal(panggilan, 3);
  assert.equal(store.getLogRentang(jid, 7).length, 1);
  assert.match(balasan[0], /400 kkal/);
  store.close();
});

test('agent: pengaman anti-klaim palsu onboarding menegur AI jika belum panggil simpan_plan_user', async () => {
  const store = buatDb(':memory:');
  const jid = '628223@s.whatsapp.net';
  store.updateUser(jid, {
    nama: 'Budi',
    status: 'ONBOARDING',
    profil: { jenis_kelamin: 'L', kondisi_fisik_dan_cedera: 'Tidak ada cedera khusus' },
  });

  let panggilan = 0;
  const mockLlm = {
    async panggilChat() {
      panggilan++;
      if (panggilan === 1) {
        return {
          choices: [{ message: { role: 'assistant', content: 'Siap Budi, rencananya udah aku simpan rapi ya untuk jam 4 sore.' } }],
        };
      }
      if (panggilan === 2) {
        return {
          choices: [
            {
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: 'tc_plan_fix',
                    type: 'function',
                    function: {
                      name: 'simpan_plan_user',
                      arguments: JSON.stringify({
                        ringkasan_plan: 'Minum air & peregangan sore',
                        daftar_jadwal: [{ nama_rutinitas: 'Minum & peregangan', hari_pola: 'hari_kerja', jam_wib: '16:00' }],
                      }),
                    },
                  },
                ],
              },
            },
          ],
        };
      }
      return { choices: [{ message: { role: 'assistant', content: 'Siap Budi, jadwal jam 4 sore udah aku catat ya.' } }] };
    },
  };

  const agent = buatAgent({ store, llm: mockLlm });
  const balasan = await agent.prosesPesan({ jid, teks: 'oke gas jam 4 sore aja' });

  assert.equal(panggilan, 3);
  assert.equal(store.getUser(jid).status, 'AKTIF');
  assert.equal(store.getJadwalUser(jid).length, 1);
  assert.match(balasan[0], /Rencana Budi/);
  assert.match(balasan[0], /16:00 WIB, Senin-Jumat: Minum & peregangan/);
  assert.match(balasan[1], /jam 4 sore/i);
  store.close();
});

test('agent: anti-klaim tidak salah tangkap "tercatat" saat membaca progres lama', async () => {
  const store = buatDb(':memory:');
  const jid = '628224@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Rina', status: 'AKTIF' });
  store.catatLogHarian(jid, { kategori: 'olahraga', ringkasan: 'Jalan 20 menit' });

  let panggilan = 0;
  const mockLlm = {
    async panggilChat() {
      panggilan++;
      if (panggilan === 1) {
        return { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'lihat_progres', arguments: '{}' } }] } }] };
      }
      return { choices: [{ message: { role: 'assistant', content: 'Minggu ini kamu sudah tercatat olahraga 1 kali, mantap!' } }] };
    },
  };
  const balasan = await buatAgent({ store, llm: mockLlm }).prosesPesan({ jid, teks: 'progresku minggu ini gimana?' });
  assert.equal(panggilan, 2);
  assert.match(balasan[0], /1 kali/);

  // Kalimat yang hanya merujuk data ("kamu tercatat ...") tanpa tool juga tidak dianggap klaim mencatat
  let panggilan2 = 0;
  const mockLlm2 = {
    async panggilChat() {
      panggilan2++;
      return { choices: [{ message: { role: 'assistant', content: 'Dari catatan, kemarin kamu tercatat jalan 20 menit.' } }] };
    },
  };
  await buatAgent({ store, llm: mockLlm2 }).prosesPesan({ jid, teks: 'kemarin aku ngapain aja ya?' });
  assert.equal(panggilan2, 1);
  store.close();
});

test('agent: tahap onboarding lengket, kata "setuju"/"kunci" biasa tidak loncat ke rencana', () => {
  const kosong = { profil: {} };
  assert.equal(tentukanTahapOnboarding(kosong, [], 'aku setuju sih tidurku berantakan'), 'GRILL_ME');
  assert.equal(tentukanTahapOnboarding(kosong, [], 'kunci motorku hilang kemarin'), 'GRILL_ME');
  assert.equal(tentukanTahapOnboarding(kosong, [], 'langsung aja bikinin rencananya'), 'SUSUN_RENCANA');
  assert.equal(tentukanTahapOnboarding(kosong, [], 'Setuju, kunci aja plannya'), 'SUSUN_RENCANA');
  // Setelah masuk SUSUN_RENCANA, pesan biasa berikutnya tidak mundur ke GRILL_ME
  assert.equal(tentukanTahapOnboarding({ profil: { _tahap: 'SUSUN_RENCANA' } }, [], 'kerja di laptop'), 'SUSUN_RENCANA');
});

test('agent: tahap SUSUN_RENCANA disimpan agar giliran berikutnya tidak mundur', async () => {
  const store = buatDb(':memory:');
  const jid = '628225@s.whatsapp.net';
  store.pastikanUser(jid, 'Tono');
  const agent = buatAgent({
    store,
    llm: { panggilChat: async () => ({ choices: [{ message: { role: 'assistant', content: 'Boleh, sebelum nyusun aku perlu tahu dulu ada cedera nggak?' } }] }) },
  });
  await agent.prosesPesan({ jid, teks: 'langsung aja bikinin rencana' });
  assert.equal(store.getUser(jid).profil._tahap, 'SUSUN_RENCANA');
  store.close();
});

test('agent: argumen tool JSON rusak tidak menyimpan log sampah', async () => {
  const store = buatDb(':memory:');
  const jid = '628226@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Rina', status: 'AKTIF' });
  const pesanTool = [];
  let panggilan = 0;
  const mockLlm = {
    async panggilChat({ messages }) {
      panggilan++;
      if (panggilan === 1) {
        return { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'catat_log_harian', arguments: '{"kategori":"makanan","ringkasan":"nasi' } }] } }] };
      }
      pesanTool.push(messages.filter((m) => m.role === 'tool').pop()?.content);
      return { choices: [{ message: { role: 'assistant', content: 'Maaf, bisa ulang menunya apa aja?' } }] };
    },
  };
  await buatAgent({ store, llm: mockLlm }).prosesPesan({ jid, teks: 'makan nasi padang' });
  assert.equal(store.getLogRentang(jid, 7).length, 0);
  assert.match(pesanTool[0], /ARGUMEN_TIDAK_VALID/);
  store.close();
});

test('db: laporan yang sama di hari yang sama tidak dicatat dua kali', () => {
  const store = buatDb(':memory:');
  const jid = '628227@s.whatsapp.net';
  store.pastikanUser(jid, 'Rina');
  const a = store.catatLogHarian(jid, { tanggal: '2026-12-20', kategori: 'olahraga', ringkasan: 'Jalan pagi 20 menit' });
  const b = store.catatLogHarian(jid, { tanggal: '2026-12-20', kategori: 'olahraga', ringkasan: 'jalan pagi 20 menit ' });
  assert.equal(b.id, a.id);
  assert.equal(b.duplikat, true);
  assert.equal(store.getLogRentang(jid, 7, '2026-12-20').length, 1);
  store.close();
});

test('team hore: supporter yang menyebut kata "mulai" di kalimat tidak ikut terdaftar onboarding', async () => {
  const store = buatDb(':memory:');
  const memberJid = '628334@s.whatsapp.net';
  const supJid = '628445@s.whatsapp.net';
  store.updateUser(memberJid, { nama: 'Budi', status: 'AKTIF' });
  const undangan = store.buatUndanganTeamHore(memberJid, { namaSupporter: 'Siti' });
  store.aktivasiTeamHore(undangan.kode_undangan, supJid, 'Siti');

  const agent = buatAgent({ store, llm: { panggilChat: async () => ({ choices: [{ message: { role: 'assistant', content: 'Coba ajak jalan santai bareng yuk.' } }] }) } });
  const balasan = await agent.prosesPesan({ jid: supJid, teks: 'kok dia mulai males ya?' });
  assert.match(balasan[0], /jalan santai/);
  assert.equal(store.getUser(supJid).status, 'SUPPORTER');

  const mulai = await agent.prosesPesan({ jid: supJid, teks: 'Mulai!', namaPengirim: 'Siti' });
  assert.ok(mulai.length >= 1);
  assert.equal(store.getUser(supJid).status, 'ONBOARDING');
  store.close();
});

test('wa: JID identitas memakai nomor asli saat pesan datang dari LID, abaikan grup & channel', () => {
  const { tentukanJidIdentitas, jidDiizinkan } = require('../src/wa');
  assert.equal(tentukanJidIdentitas({ remoteJid: '99887766@lid', remoteJidAlt: '6281234@s.whatsapp.net' }), '6281234@s.whatsapp.net');
  assert.equal(tentukanJidIdentitas({ remoteJid: '6281234:12@s.whatsapp.net' }), '6281234@s.whatsapp.net');
  assert.equal(tentukanJidIdentitas({ remoteJid: '99887766@lid' }), '99887766@lid');
  assert.equal(tentukanJidIdentitas({ remoteJid: '1203@g.us' }), null);
  assert.equal(tentukanJidIdentitas({ remoteJid: 'status@broadcast' }), null);
  assert.equal(tentukanJidIdentitas({ remoteJid: '1203@newsletter' }), null);

  assert.equal(jidDiizinkan('6281234@s.whatsapp.net', { remoteJid: '99887766@lid' }, ['6281234']), true);
  assert.equal(jidDiizinkan('6289999@s.whatsapp.net', {}, ['6281234']), false);
  assert.equal(jidDiizinkan('6289999@s.whatsapp.net', {}, []), true);
});

test('media: deteksi stiker, dokumen, gambar-sebagai-dokumen, dan teks kutipan', () => {
  const { deteksiMedia, ekstrakKutipan } = require('../src/media');
  assert.equal(deteksiMedia({ stickerMessage: { mimetype: 'image/webp' } }).tipe, 'stiker');
  assert.equal(deteksiMedia({ documentMessage: { mimetype: 'application/pdf' } }).tipe, 'dokumen');
  assert.equal(deteksiMedia({ documentMessage: { mimetype: 'image/jpeg' } }).tipe, 'foto');
  assert.equal(
    ekstrakKutipan({ extendedTextMessage: { text: 'udah', contextInfo: { quotedMessage: { conversation: 'Waktunya jalan pagi 20 menit ya!' } } } }),
    'Waktunya jalan pagi 20 menit ya!',
  );
  assert.equal(ekstrakKutipan({ conversation: 'halo' }), '');
});

function buatSocketPalsu() {
  const terkirim = [];
  return {
    terkirim,
    sock: {
      async sendMessage(jid, isi) { terkirim.push({ jid, teks: isi.text }); },
      async sendPresenceUpdate() {},
      async readMessages() {},
    },
  };
}

const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

test('wa: pesan yang masuk saat AI masih memproses tidak diproses paralel, dan urutan VN + teks terjaga', async () => {
  const config = require('../src/config');
  const jedaAsli = config.chat.jedaBalasMs;
  config.chat.jedaBalasMs = 20;
  try {
    const { buatKoneksiWa } = require('../src/wa');
    const { sock, terkirim } = buatSocketPalsu();
    let aktif = 0;
    let palingBanyakBersamaan = 0;
    const diterima = [];
    const wa = buatKoneksiWa({
      mediaHandler: {
        async unduhBuffer() { return Buffer.from('x'); },
        async transkripVoiceNote() { await tunggu(60); return 'aku udah jalan pagi'; },
        async bacaFotoKesehatan() { return 'foto'; },
      },
      onPesanSiap: async ({ teks }) => {
        aktif++;
        palingBanyakBersamaan = Math.max(palingBanyakBersamaan, aktif);
        diterima.push(teks);
        await tunggu(80);
        aktif--;
        return [`balasan untuk: ${teks}`];
      },
    });
    wa._uji.pasangSocket(sock);
    const jid = '6281111@s.whatsapp.net';
    const pesan = (id, message) => ({ key: { remoteJid: jid, fromMe: false, id }, message, pushName: 'Budi' });

    // VN lalu teks hampir bersamaan -> diproses jadi satu giliran dengan urutan VN dulu
    await wa._uji.tanganiPesanMasuk(pesan('1', { audioMessage: { mimetype: 'audio/ogg', fileLength: 10 } }));
    await wa._uji.tanganiPesanMasuk(pesan('2', { conversation: 'terus abis itu sarapan' }));
    await tunggu(100); // giliran pertama sedang diproses AI
    // Pesan baru saat AI masih memproses -> ditampung, bukan diproses paralel
    await wa._uji.tanganiPesanMasuk(pesan('3', { conversation: 'eh satu lagi' }));
    await tunggu(300);

    assert.equal(palingBanyakBersamaan, 1);
    assert.equal(diterima.length, 2);
    assert.match(diterima[0], /^\[Voice Note ditranskrip\]: aku udah jalan pagi\n\nterus abis itu sarapan$/);
    assert.equal(diterima[1], 'eh satu lagi');
    assert.equal(terkirim.length, 2);
  } finally {
    config.chat.jedaBalasMs = jedaAsli;
  }
});

test('wa: gagal baca VN membalas pesan ramah tanpa detail error teknis', async () => {
  const config = require('../src/config');
  const jedaAsli = config.chat.jedaBalasMs;
  config.chat.jedaBalasMs = 10;
  try {
    const { buatKoneksiWa } = require('../src/wa');
    const { sock, terkirim } = buatSocketPalsu();
    const wa = buatKoneksiWa({
      mediaHandler: {
        async unduhBuffer() { return Buffer.from('x'); },
        async transkripVoiceNote() { throw new Error('400 Bad Request: input_audio unsupported'); },
      },
      onPesanSiap: async () => ['tidak boleh terpanggil'],
    });
    wa._uji.pasangSocket(sock);
    await wa._uji.tanganiPesanMasuk({ key: { remoteJid: '6282222@s.whatsapp.net', id: 'x' }, message: { audioMessage: { mimetype: 'audio/ogg' } } });
    await tunggu(60);
    assert.equal(terkirim.length, 1);
    assert.match(terkirim[0].teks, /voice note/i);
    assert.doesNotMatch(terkirim[0].teks, /400|Bad Request|input_audio/);
  } finally {
    config.chat.jedaBalasMs = jedaAsli;
  }
});

test('profil: faktor_kesehatan dinamis menambah faktor baru tanpa menghapus faktor lama', async () => {
  const store = buatDb(':memory:');
  const { buatEksekutorTools, gabungFaktorKesehatan } = require('../src/tools');
  const tools = buatEksekutorTools(store);
  const jid = '628890@s.whatsapp.net';

  await tools.perbarui_profil_user({ faktor_kesehatan: { stres: 'tinggi menjelang deadline', kopi: '3 gelas/hari' } }, { jid });
  await tools.perbarui_profil_user({ faktor_kesehatan: { riwayat_keluarga: 'ayah hipertensi', hobi_masak: 'suka masak pedas' } }, { jid });
  await tools.perbarui_profil_user({ faktor_kesehatan: { tingkat_stres: 'mulai berkurang setelah cuti' } }, { jid });

  const faktor = store.getUser(jid).profil.faktor_kesehatan;
  assert.equal(faktor.kafein, '3 gelas/hari'); // alias "kopi" -> kunci baku "kafein"
  assert.equal(faktor.riwayat_penyakit_keluarga, 'ayah hipertensi');
  assert.equal(faktor.stres, 'mulai berkurang setelah cuti'); // diperbarui, bukan diduplikasi
  assert.deepEqual(faktor.lainnya, { hobi_masak: 'suka masak pedas' }); // kunci non-baku tidak mengotori kunci utama
  assert.equal(Object.keys(faktor).filter((k) => k.includes('stres')).length, 1);

  // Nilai kosong tidak menghapus faktor lama
  assert.deepEqual(gabungFaktorKesehatan({ rokok: '5 batang/hari' }, { rokok: '' }), { rokok: '5 batang/hari' });
  store.close();
});

test('profil: goals/sarana digabung dan catatan peristiwa jadi memori bertanggal', () => {
  const store = buatDb(':memory:');
  const { terapkanUpdateProfil } = require('../src/tools');
  const { tanggalHariIniISO } = require('../src/waktu');
  const jid = '628891@s.whatsapp.net';
  terapkanUpdateProfil(store, jid, { goals: ['Turun BB'], sarana: ['matras'] });
  terapkanUpdateProfil(store, jid, { goals: ['turun bb', 'Tidur cukup'], peristiwa: ['lutut kiri sakit habis futsal'] });
  terapkanUpdateProfil(store, jid, { peristiwa: ['lutut kiri sakit habis futsal'] }); // duplikat diabaikan

  const p = store.getUser(jid).profil;
  assert.deepEqual(p.goals, ['Turun BB', 'Tidur cukup']);
  assert.deepEqual(p.sarana, ['matras']);
  assert.deepEqual(p.catatan_peristiwa, [`${tanggalHariIniISO()}: lutut kiri sakit habis futsal`]);
  store.close();
});

test('ekstraktor: baca JSON (meski dibungkus ```), saring field, dan simpan ke profil', async () => {
  const { buatEkstraktorProfil, parseJsonDariTeks } = require('../src/ekstraktor');
  assert.deepEqual(parseJsonDariTeks('```json\n{"umur": 30}\n```'), { umur: 30 });
  assert.equal(parseJsonDariTeks('maaf tidak ada'), null);

  const store = buatDb(':memory:');
  const jid = '628892@s.whatsapp.net';
  store.updateUser(jid, { profil: { nama_wa: 'Mirza' } });
  let promptEkstraksi = null;
  const ekstraktor = buatEkstraktorProfil({
    store,
    llm: {
      async panggilChat({ tier, messages }) {
        assert.equal(tier, 'cheap');
        promptEkstraksi = messages[1].content;
        return {
          choices: [{
            message: {
              content: '```json\n{"nama":"Mirza","panggilan":"Mas Mirza","umur":"31","status":"AKTIF","faktor_kesehatan":{"kopi":"2 gelas"},"peristiwa":"baru pindah kerja"}\n```',
            },
          }],
        };
      },
    },
  });

  const data = await ekstraktor.jalankan({ jid, teksUser: 'Mas aja, umurku 31. Kopi 2 gelas sehari', balasan: 'Siap Mas Mirza!', pesanSebelumnya: 'Aku panggil siapa nih?' });
  assert.equal(data.status, undefined); // field tak dikenal dibuang
  assert.match(promptEkstraksi, /PESAN SEBELUMNYA DARI PENDAMPING/);
  const u = store.getUser(jid);
  assert.equal(u.nama, 'Mirza');
  assert.equal(u.profil.panggilan, 'Mas Mirza');
  assert.equal(u.profil.jenis_kelamin, 'L');
  assert.equal(u.profil.umur, 31);
  assert.equal(u.profil.faktor_kesehatan.kafein, '2 gelas');
  assert.equal(u.profil.catatan_peristiwa.length, 1);
  store.close();
});

test('agent: dengan ekstraktor, AI percakapan tidak ditawari tool profil dan giliran berikutnya memakai profil terbaru', async () => {
  const store = buatDb(':memory:');
  const jid = '628893@s.whatsapp.net';
  store.updateUser(jid, { profil: { nama_wa: 'Rina' } });
  store.tambahHistory(jid, 'user', 'p');
  store.tambahHistory(jid, 'assistant', 'Aku panggil siapa nih?');

  const toolsDitawarkan = [];
  const promptSistem = [];
  const llm = {
    async panggilChat({ tools, messages }) {
      toolsDitawarkan.push((tools || []).map((t) => t.function.name));
      promptSistem.push(messages[0].content);
      return { choices: [{ message: { role: 'assistant', content: 'Siap, Bu Rina! Lagi pengen benahi apa nih?' } }] };
    },
  };
  let ekstraksiSelesai = false;
  const ekstraktor = {
    async jalankan({ jid: j }) {
      await new Promise((r) => setTimeout(r, 30));
      store.updateUser(j, { nama: 'Rina', profil: { panggilan: 'Bu Rina', jenis_kelamin: 'P' } });
      ekstraksiSelesai = true;
    },
  };
  const agent = buatAgent({ store, llm, ekstraktor });

  await agent.prosesPesan({ jid, teks: 'Bu Rina aja' });
  assert.equal(ekstraksiSelesai, false); // berjalan di belakang layar, balasan tidak menunggu
  assert.ok(!toolsDitawarkan[0].includes('simpan_profil_sementara'));

  await agent.prosesPesan({ jid, teks: 'mau benahi tidur' });
  assert.equal(ekstraksiSelesai, true);
  assert.match(promptSistem[1], /PANGGILAN: Bu Rina/);
  await agent.tungguSemuaEkstraksi(); // jangan tutup DB saat ekstraksi giliran terakhir masih jalan
  store.close();
});

test('prompt harian: gali faktor kesehatan hanya di giliran yang diizinkan', () => {
  const { buatPromptHarian } = require('../src/prompts');
  const user = { jid: 'x', nama: 'Rina', status: 'AKTIF', gaya_bahasa: 'santai', profil: { faktor_kesehatan: { stres: 'sedang' } }, plan: {} };
  const boleh = buatPromptHarian(user, [], [], [], { catatOtomatis: true, bolehGaliFaktor: true });
  const tidak = buatPromptHarian(user, [], [], [], { catatOtomatis: true, bolehGaliFaktor: false });
  assert.match(boleh, /BOLEH menyelipkan 1 pertanyaan santai/);
  assert.match(boleh, /pola lembur/);
  assert.doesNotMatch(boleh, /tingkat stres kerja/); // sudah diketahui, tidak digali lagi
  assert.match(tidak, /jangan menggali faktor baru/);
  assert.match(boleh, /tercatat otomatis/);
});

test('team hore: aktivasi kode, notif member, tolak diri sendiri, dan berhenti', async () => {
  const store = buatDb(':memory:');
  const memberJid = '628333@s.whatsapp.net';
  const supJid = '628444@s.whatsapp.net';
  store.updateUser(memberJid, { nama: 'Budi', status: 'AKTIF' });

  const undangan = store.buatUndanganTeamHore(memberJid, { namaSupporter: 'Siti', hubungan: 'istri' });
  const notifTerkirim = [];

  const agent = buatAgent({
    store,
    llm: { panggilChat: async () => { throw new Error('tidak boleh panggil LLM untuk kode hore'); } },
    kirimNotifKeJid: async (jid, pesan) => notifTerkirim.push({ jid, pesan }),
  });

  // Member tidak bisa aktivasi kodenya sendiri
  const gagalSendiri = await agent.prosesPesan({ jid: memberJid, teks: `Halo ${undangan.kode_undangan}` });
  assert.match(gagalSendiri[0], /dirimu sendiri/i);

  // Supporter aktivasi
  const sukses = await agent.prosesPesan({
    jid: supJid,
    teks: `Halo, saya mau jadi Team Hore untuk Budi (${undangan.kode_undangan})`,
    namaPengirim: 'Siti',
  });
  assert.match(sukses.join(' '), /Team Hore/);
  assert.match(sukses.at(-1), /panggil kamu siapa, dan kamu siapanya \*Budi\*/); // nama & hubungan ditanya ke orangnya
  assert.equal(notifTerkirim.length, 1);
  assert.equal(notifTerkirim[0].jid, memberJid);
  assert.equal(store.getUser(supJid).status, 'SUPPORTER');

  // Supporter berhenti
  const stop = await agent.prosesPesan({ jid: supJid, teks: 'berhenti team hore' });
  assert.match(stop[0], /nggak kirim kabar soal \*Budi\* lagi/);
  assert.equal(store.getMemberYangDidukung(supJid).length, 0);

  store.close();
});

test('scheduler: pengingat custom, alert kendor dengan cooldown, dan rekap mingguan aman privasi', async () => {
  const store = buatDb(':memory:');
  const memberJid = '628555@s.whatsapp.net';
  const supJid = '628666@s.whatsapp.net';

  store.updateUser(memberJid, { nama: 'Dedi', status: 'AKTIF' });
  store.tambahJadwalUser(memberJid, { nama_rutinitas: 'Cek tensi', hari_pola: 'setiap_hari', jam_wib: '07:00', tipe: 'PENGINGAT' });

  // Log terakhir 4 hari lalu (2026-12-16) dengan angka tensi sensitif
  store.catatLogHarian(memberJid, {
    tanggal: '2026-12-16',
    kategori: 'tensi',
    ringkasan: 'Tensi 145/95',
    data: { sistolik: 145, diastolik: 95 },
  });

  const undangan = store.buatUndanganTeamHore(memberJid, { namaSupporter: 'Agus', batasHariKendor: 3 });
  store.aktivasiTeamHore(undangan.kode_undangan, supJid, 'Agus');

  const terkirim = [];
  const scheduler = buatScheduler({
    store,
    llm: {
      async panggilChat() {
        return { choices: [{ message: { role: 'assistant', content: 'Halo Dedi, waktunya cek tensi pagi ini.' } }] };
      },
    },
    kirimPesan: async (jid, pesan) => terkirim.push({ jid, pesan }),
  });

  // 1. Pengingat jam 07:00 WIB (Minggu 2026-12-20)
  const mingguPagi = new Date('2026-12-20T07:00:00+07:00');
  assert.equal(await scheduler.jalankanCekPengingat(mingguPagi), 1);
  // Panggil lagi di hari yang sama -> tidak duplikat
  assert.equal(await scheduler.jalankanCekPengingat(mingguPagi), 0);

  // 2. Cek kendor (selisih 4 hari >= 3) -> kirim ke Team Hore
  assert.equal(await scheduler.jalankanCekKendorTeamHore(mingguPagi), 1);
  const pesanKendor = terkirim.find((x) => x.jid === supJid);
  assert.ok(pesanKendor);
  assert.doesNotMatch(pesanKendor.pesan, /145/); // angka sensitif tidak bocor

  // Cek kendor besoknya -> masih kena cooldown (4 hari)
  const senin = new Date('2026-12-21T20:30:00+07:00');
  assert.equal(await scheduler.jalankanCekKendorTeamHore(senin), 0);

  // 3. Rekap mingguan -> 1 ke member, 1 ke Team Hore tanpa angka medis
  const hasilRekap = await scheduler.jalankanRekapMingguan(mingguPagi);
  assert.deepEqual(hasilRekap, { totalMember: 1, totalHore: 1 });
  const pesanRekapHore = terkirim.filter((x) => x.jid === supJid).pop();
  assert.match(pesanRekapHore.pesan, /1 dari 7 hari/);
  assert.doesNotMatch(pesanRekapHore.pesan, /145/);

  store.close();
});

// ========== FITUR HARIAN: JEDA, KOREKSI LOG, KARTU RENCANA, HAPUS DATA ==========

function llmTakBolehDipanggil() {
  return {
    async panggilChat() {
      throw new Error('LLM tidak boleh dipanggil di alur ini');
    },
  };
}

test('db: migrasi v1 -> v5 menambah kolom jeda & penanda sapaan tanpa menghilangkan data, plus cadangan sebelum migrasi', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const Database = require('better-sqlite3');

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'es-migrasi-'));
  const lokasi = path.join(folder, 'bot.db');
  try {
    // Bentuk DB lama: skema v1 tanpa kolom tambahan
    buatDb(lokasi).close();
    const mentah = new Database(lokasi);
    for (const kolom of ['jeda_sampai', 'terakhir_sapa_kendor', 'terakhir_sapa_onboarding', 'jeda_mulai']) {
      mentah.exec(`ALTER TABLE users DROP COLUMN ${kolom}`);
    }
    mentah.pragma('user_version = 1');
    mentah
      .prepare("INSERT INTO users (jid, nama, status, gaya_bahasa, dibuat_pada, diperbarui_pada) VALUES ('lama@s.whatsapp.net', 'Lama', 'AKTIF', 'santai', 'x', 'x')")
      .run();
    mentah.close();

    const store = buatDb(lokasi);
    assert.equal(store.db.pragma('user_version', { simple: true }), 5);
    assert.ok(store.db.prepare('PRAGMA table_info(team_hore)').all().some((c) => c.name === 'jumlah_alert_kendor'));
    const kolomUsers = store.db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    for (const kolom of ['jeda_sampai', 'terakhir_sapa_kendor', 'terakhir_sapa_onboarding', 'jeda_mulai']) {
      assert.ok(kolomUsers.includes(kolom), kolom);
    }
    assert.equal(store.getUser('lama@s.whatsapp.net').nama, 'Lama');
    assert.ok(fs.readdirSync(path.join(folder, 'backups')).some((f) => f.startsWith('sebelum-migrasi-v5')));
    store.close();
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('db: updateUser hanya mengubah kolom yang dikirim', () => {
  const store = buatDb(':memory:');
  const jid = '628700@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dewi', status: 'AKTIF', plan: { ringkasan_plan: 'Jalan pagi' }, profil: { domisili: 'Bogor' } });
  const u = store.updateUser(jid, { jeda_sampai: '2026-12-30' });
  assert.equal(u.nama, 'Dewi');
  assert.equal(u.status, 'AKTIF');
  assert.equal(u.plan.ringkasan_plan, 'Jalan pagi');
  assert.equal(u.profil.domisili, 'Bogor');
  assert.equal(u.jeda_sampai, '2026-12-30');
  store.updateUser(jid, { kolom_ngawur: 'x' }); // kolom di luar whitelist diabaikan, tidak error
  store.close();
});

test('tools: jeda pendampingan menghentikan pengingat & alert kendor, lanjut menyalakannya lagi', async () => {
  const { buatEksekutorTools } = require('../src/tools');
  const { tanggalHariIniISO, tanggalMundurISO, jamMenitWIB } = require('../src/waktu');
  const { sedangJeda } = require('../src/db');
  const store = buatDb(':memory:');
  const tools = buatEksekutorTools(store);
  const jid = '628701@s.whatsapp.net';
  const supJid = '628702@s.whatsapp.net';
  const sekarang = new Date();
  store.updateUser(jid, { nama: 'Dewi', status: 'AKTIF' });
  store.tambahJadwalUser(jid, { nama_rutinitas: 'Jalan sore', hari_pola: 'setiap_hari', jam_wib: jamMenitWIB(sekarang) });
  store.db.prepare('UPDATE jadwal_user SET terakhir_terkirim = NULL').run(); // stabil walau menit berganti di tengah test
  const undangan = store.buatUndanganTeamHore(jid, { namaSupporter: 'Sari', batasHariKendor: 3 });
  store.aktivasiTeamHore(undangan.kode_undangan, supJid);

  const terkirim = [];
  const scheduler = buatScheduler({
    store,
    llm: { panggilChat: async () => ({ choices: [{ message: { content: 'Halo Dewi, waktunya jalan sore ya.' } }] }) },
    kirimPesan: async (to, pesan) => terkirim.push({ to, pesan }),
  });

  // Jeda 3 hari = hari ini + 2 hari ke depan (inklusif)
  const jeda = await tools.jeda_pendampingan({ jumlah_hari: 3 }, { jid });
  assert.equal(jeda.ok, true);
  assert.equal(jeda.jeda_sampai, tanggalMundurISO(-2));
  assert.equal(sedangJeda(store.getUser(jid)), true);
  assert.equal(await scheduler.jalankanCekPengingat(sekarang), 0);

  // Member sedang jeda tidak dilaporkan kendor ke Team Hore walau sudah lama tidak lapor
  const nantiSepuluhHari = new Date(sekarang.getTime() + 10 * 24 * 60 * 60 * 1000);
  store.updateUser(jid, { jeda_sampai: tanggalMundurISO(-10) });
  assert.equal(await scheduler.jalankanCekKendorTeamHore(nantiSepuluhHari), 0);

  // Tanggal jeda di masa lalu ditolak
  const salah = await tools.jeda_pendampingan({ sampai_tanggal: '2020-01-01' }, { jid });
  assert.equal(salah.ok, false);
  assert.match(salah.error, /TANGGAL_TIDAK_VALID/);

  // Lanjut: jeda_sampai jadi kemarin, pengingat jalan lagi
  const lanjut = await tools.lanjutkan_pendampingan({}, { jid });
  assert.equal(lanjut.ok, true);
  assert.equal(store.getUser(jid).jeda_sampai, tanggalMundurISO(1));
  assert.equal(sedangJeda(store.getUser(jid)), false);
  assert.equal(await scheduler.jalankanCekPengingat(sekarang), 1);

  // Hitungan kendor dimulai dari akhir jeda, bukan dari log terakhir yang sudah lama
  assert.equal(await scheduler.jalankanCekKendorTeamHore(sekarang), 0);

  // Jeda tanpa batas sampai user bilang lanjut
  const tanpaBatas = await tools.jeda_pendampingan({}, { jid });
  assert.equal(tanpaBatas.tanpa_batas, true);
  assert.ok(sedangJeda(store.getUser(jid), '2030-01-01'));
  assert.ok(tanggalHariIniISO() < '9999-12-31');
  store.close();
});

test('tools: ubah_log dan hapus_log hanya untuk log milik user sendiri', async () => {
  const { buatEksekutorTools } = require('../src/tools');
  const store = buatDb(':memory:');
  const tools = buatEksekutorTools(store);
  const jid = '628703@s.whatsapp.net';
  const lain = '628704@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dewi', status: 'AKTIF' });
  store.updateUser(lain, { nama: 'Orang Lain', status: 'AKTIF' });

  const log = store.catatLogHarian(jid, { kategori: 'tensi', ringkasan: 'Tensi 150/90', data: { sistolik: 150, diastolik: 90 } });
  const logLain = store.catatLogHarian(lain, { kategori: 'olahraga', ringkasan: 'Jalan 20 menit' });

  const ubah = await tools.ubah_log({ log_id: log.id, ringkasan: 'Tensi 130/90', data: { sistolik: 130 } }, { jid });
  assert.equal(ubah.ok, true);
  assert.equal(ubah.log.ringkasan, 'Tensi 130/90');
  assert.deepEqual(ubah.log.data, { sistolik: 130, diastolik: 90 }); // data lama di-merge

  const bukanMilik = await tools.hapus_log({ log_id: logLain.id }, { jid });
  assert.equal(bukanMilik.ok, false);
  assert.match(bukanMilik.error, /LOG_TIDAK_DITEMUKAN/);
  assert.ok(store.getLogById(logLain.id));

  const tanggalSalah = await tools.ubah_log({ log_id: log.id, tanggal: 'kemarin' }, { jid });
  assert.equal(tanggalSalah.ok, false);

  const hapus = await tools.hapus_log({ log_id: log.id }, { jid });
  assert.equal(hapus.ok, true);
  assert.equal(store.getLogRentang(jid, 7).length, 0);
  store.close();
});

test('tools: perbarui_plan hanya mengubah bagian yang dikirim dan menggabung detail_program', async () => {
  const { buatEksekutorTools } = require('../src/tools');
  const store = buatDb(':memory:');
  const tools = buatEksekutorTools(store);
  const jid = '628705@s.whatsapp.net';
  store.updateUser(jid, {
    status: 'AKTIF',
    plan: {
      ringkasan_plan: 'Jalan pagi 15 menit',
      detail_program: { fokus_utama: 'Jalan pagi', plan_b: 'Jalan di tempat 10 menit' },
      catatan_keamanan: 'Stop kalau lutut nyeri',
    },
  });

  const kosong = await tools.perbarui_plan({}, { jid });
  assert.equal(kosong.ok, false);
  assert.match(kosong.error, /TIDAK_ADA_PERUBAHAN/);

  const hasil = await tools.perbarui_plan(
    { detail_program: { takaran_dan_langkah: 'Naik jadi 20 menit', plan_b: '' }, kebiasaan_pendukung: ['Minum 2 gelas air setelah bangun'] },
    { jid },
  );
  assert.equal(hasil.ok, true);
  const plan = store.getUser(jid).plan;
  assert.equal(plan.ringkasan_plan, 'Jalan pagi 15 menit');
  assert.equal(plan.catatan_keamanan, 'Stop kalau lutut nyeri');
  assert.equal(plan.detail_program.fokus_utama, 'Jalan pagi');
  assert.equal(plan.detail_program.plan_b, 'Jalan di tempat 10 menit'); // string kosong tidak menimpa
  assert.equal(plan.detail_program.takaran_dan_langkah, 'Naik jadi 20 menit');
  assert.deepEqual(plan.kebiasaan_pendukung, ['Minum 2 gelas air setelah bangun']);
  store.close();
});

test('kartu rencana: poin singkat, pakai panggilan, hari mudah dibaca, dan tanpa tanda pisah panjang', () => {
  const { buatKartuRencana } = require('../src/kartu');
  const { hariPolaKeTeks } = require('../src/waktu');
  const kartu = buatKartuRencana(
    {
      nama: 'Andi',
      profil: { panggilan: 'Mas Andi' },
      plan: {
        ringkasan_plan: 'Jalan pagi bertahap',
        detail_program: { fokus_utama: 'Jalan pagi low-impact', takaran_dan_langkah: '15 menit, naik 5 menit tiap minggu', plan_b: 'Jalan di tempat kalau hujan' },
        kebiasaan_pendukung: ['Minum air setelah bangun'],
        catatan_keamanan: 'Berhenti kalau lutut nyeri. Istirahatkan dua hari lalu cek lagi.',
      },
    },
    [
      { jam_wib: '06:00', hari_pola: 'senin,rabu,jumat', nama_rutinitas: 'Jalan pagi' },
      { jam_wib: '21:00', hari_pola: 'setiap_hari', nama_rutinitas: 'Siap-siap tidur' },
    ],
  );
  assert.match(kartu, /^📋 \*Rencana Mas Andi\*/);
  assert.match(kartu, /🎯 Jalan pagi low-impact/);
  assert.match(kartu, /\*Plan B:\* Jalan di tempat/);
  assert.match(kartu, /⚠️ Berhenti kalau lutut nyeri\n/); // cukup kalimat pertama
  assert.match(kartu, /06:00 WIB, Senin, Rabu & Jumat: Jalan pagi/);
  assert.match(kartu, /21:00 WIB, tiap hari: Siap-siap tidur/);
  assert.doesNotMatch(kartu, /naik 5 menit tiap minggu|Minum air setelah bangun|Istirahatkan/); // detail hanya kalau diminta
  assert.doesNotMatch(kartu, /[—–]/);
  assert.equal(hariPolaKeTeks('akhir_pekan'), 'Sabtu & Minggu');
  assert.equal(hariPolaKeTeks('hari_kerja'), 'Senin-Jumat');

  assert.match(buatKartuRencana({ plan: { ringkasan_plan: 'Jalan', detail_program: { plan_b: 'Capek? 5 menit aja. Boleh di rumah.' } } }), /Plan B:\* Capek\? 5 menit aja\n/);

  // Tanpa detail program: tetap ada fokus dari ringkasan, tanpa bagian kosong
  const minimal = buatKartuRencana({ nama: 'Budi', profil: {}, plan: { ringkasan_plan: 'Kurangi gula' } }, []);
  assert.match(minimal, /🎯 Kurangi gula/);
  assert.doesNotMatch(minimal, /Plan B|⏰|⚠️|undefined|null/);
});

test('agent: kartu rencana ikut masuk riwayat obrolan supaya AI tahu apa yang sudah dilihat user', async () => {
  const store = buatDb(':memory:');
  const jid = '628706@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Budi', profil: { jenis_kelamin: 'L', kondisi_fisik_dan_cedera: 'Aman', _tahap: 'SUSUN_RENCANA' } });
  let panggilan = 0;
  const llm = {
    async panggilChat() {
      panggilan++;
      if (panggilan === 1) {
        return {
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{
                id: 'tc_kartu',
                type: 'function',
                function: {
                  name: 'simpan_plan_user',
                  arguments: JSON.stringify({ ringkasan_plan: 'Tidur jam 22', daftar_jadwal: [{ nama_rutinitas: 'Wind-down', hari_pola: 'setiap_hari', jam_wib: '21:30' }] }),
                },
              }],
            },
          }],
        };
      }
      return { choices: [{ message: { role: 'assistant', content: 'Siap, Budi! Ringkasannya di atas ya. Mau sekalian ajak 1 orang jadi Team Hore?' } }] };
    },
  };
  const agent = buatAgent({ store, llm });
  const balasan = await agent.prosesPesan({ jid, teks: 'oke setuju' });
  assert.equal(balasan.length, 2); // kartu rencana, balasan AI
  assert.match(balasan[0], /Rencana Budi/);
  assert.doesNotMatch(balasan.join(' '), /HORE-/); // undangan menunggu user bilang mau
  const riwayatAi = store.getHistory(jid).filter((h) => h.role === 'assistant').at(-1).content;
  assert.match(riwayatAi, /Rencana Budi[\s\S]*Team Hore/);
  store.close();
});

test('agent: hapus data minta konfirmasi dulu, lalu menghapus semua data setelah YA HAPUS', async () => {
  const store = buatDb(':memory:');
  const jid = '628707@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dewi', status: 'AKTIF', profil: { domisili: 'Bogor' } });
  store.tambahJadwalUser(jid, { nama_rutinitas: 'Jalan', hari_pola: 'setiap_hari', jam_wib: '06:00' });
  store.catatLogHarian(jid, { kategori: 'olahraga', ringkasan: 'Jalan 20 menit' });
  store.buatUndanganTeamHore(jid, { namaSupporter: 'Sari' });

  const agent = buatAgent({ store, llm: llmTakBolehDipanggil() });

  const konfirmasi = await agent.prosesPesan({ jid, teks: 'Tolong hapus semua data saya' });
  assert.match(konfirmasi.join('\n'), /YA HAPUS/);
  assert.match(konfirmasi.join('\n'), /hilang permanen/);
  assert.ok(store.getUser(jid)); // belum dihapus sebelum dikonfirmasi

  const selesai = await agent.prosesPesan({ jid, teks: 'Ya, hapus!' });
  assert.match(selesai[0], /sudah aku hapus/);
  assert.equal(store.getUser(jid), null);
  assert.equal(store.getJadwalUser(jid).length, 0);
  assert.equal(store.getLogRentang(jid, 7).length, 0);
  assert.equal(store.getTeamHoreMember(jid).length, 0);
  assert.equal(store.getHistory(jid).length, 0);

  // Pengirim tanpa data apa pun
  const tanpaData = await agent.prosesPesan({ jid: '628799@s.whatsapp.net', teks: 'hapus data' });
  assert.match(tanpaData[0], /belum menyimpan data/);
  assert.equal(store.getUser('628799@s.whatsapp.net'), null);
  store.close();
});

test('agent: hapus data bisa dibatalkan, kedaluwarsa setelah 10 menit, dan tidak salah tangkap koreksi log', async () => {
  const store = buatDb(':memory:');
  const jid = '628708@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dewi', status: 'AKTIF' });
  let waktu = 1_000_000;
  let panggilanLlm = 0;
  const llm = {
    async panggilChat() {
      panggilanLlm++;
      return { choices: [{ message: { role: 'assistant', content: 'Boleh, log tensi yang mana yang mau dihapus?' } }] };
    },
  };
  const agent = buatAgent({ store, llm, jam: () => waktu });

  // Batal
  await agent.prosesPesan({ jid, teks: 'hapus data' });
  const batal = await agent.prosesPesan({ jid, teks: 'nggak jadi deh' });
  assert.match(batal[0], /nggak jadi aku hapus/);
  assert.ok(store.getUser(jid));

  // Kedaluwarsa
  await agent.prosesPesan({ jid, teks: 'hapus akun aku' });
  waktu += 11 * 60 * 1000;
  const telat = await agent.prosesPesan({ jid, teks: 'YA HAPUS' });
  assert.match(telat[0], /lewat 10 menit/);
  assert.ok(store.getUser(jid));
  assert.equal(panggilanLlm, 0);

  // "hapus data tensi kemarin" = koreksi log, diteruskan ke AI
  await agent.prosesPesan({ jid, teks: 'hapus data tensi kemarin' });
  assert.equal(panggilanLlm, 1);
  assert.ok(store.getUser(jid));
  store.close();
});

test('agent: user yang kembali setelah lama disambut tanpa dihakimi', async () => {
  const { blokKembaliSetelahLama } = require('../src/agent');
  const { tanggalMundurISO } = require('../src/waktu');
  assert.equal(blokKembaliSetelahLama({ terakhir_interaksi: '2026-12-21' }, 'HARIAN', '2026-12-22'), null);
  assert.match(blokKembaliSetelahLama({ terakhir_interaksi: '2026-12-17' }, 'HARIAN', '2026-12-22'), /5 hari lalu.*tanpa menyindir/s);
  assert.match(blokKembaliSetelahLama({ terakhir_interaksi: '2026-12-21' }, 'GRILL_ME', '2026-12-22'), /terhenti 1 hari lalu/);
  assert.equal(blokKembaliSetelahLama({ terakhir_interaksi: null }, 'HARIAN', '2026-12-22'), null);

  const store = buatDb(':memory:');
  const jid = '628709@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dewi', status: 'AKTIF', terakhir_interaksi: tanggalMundurISO(6) });
  const prompt = [];
  const llm = {
    async panggilChat({ messages }) {
      prompt.push(messages[0].content);
      return { choices: [{ message: { role: 'assistant', content: 'Halo Dewi, seneng banget kamu mampir lagi!' } }] };
    },
  };
  const agent = buatAgent({ store, llm });
  await agent.prosesPesan({ jid, teks: 'halo, maaf lama ngilang' });
  assert.match(prompt[0], /USER BARU KEMBALI: user terakhir ngobrol 6 hari lalu/);
  await agent.prosesPesan({ jid, teks: 'tadi udah jalan kaki' });
  assert.doesNotMatch(prompt[1], /USER BARU KEMBALI/); // interaksi sudah tersentuh hari ini
  store.close();
});

test('prompt harian: ID log tampil untuk koreksi, status jeda tampil di STATE', () => {
  const { buatPromptHarian } = require('../src/prompts');
  const user = { jid: 'x', nama: 'Dewi', status: 'AKTIF', gaya_bahasa: 'santai', profil: {}, plan: {}, jeda_sampai: '9999-12-31' };
  const logs = [{ id: 42, tanggal: '2026-12-21', kategori: 'tensi', ringkasan: 'Tensi 150/90', data: {} }];
  const prompt = buatPromptHarian(user, [], logs, [], { catatOtomatis: true });
  assert.match(prompt, /\[ID 42\] 2026-12-21 \[tensi\] Tensi 150\/90/);
  assert.match(prompt, /SEDANG JEDA tanpa batas waktu/);
  assert.match(prompt, /jangan menagih laporan/);
  assert.match(prompt, /`ubah_log`/);
  assert.match(prompt, /\*hapus data\*/);

  const aktif = buatPromptHarian({ ...user, jeda_sampai: '2020-01-01' }, [], logs, [], { catatOtomatis: true });
  assert.doesNotMatch(aktif, /SEDANG JEDA/);
});

// ========== SCHEDULER: SUSULAN, KONTEKS, SAPAAN, ZONA WAKTU ==========

const SATU_HARI_MS = 24 * 60 * 60 * 1000;

function llmPencatat(balasan = 'Halo, waktunya rutinitas sehatmu ya.') {
  const panggilan = [];
  return {
    panggilan,
    async panggilChat(arg) {
      panggilan.push(arg);
      const isi = typeof balasan === 'function' ? balasan(arg) : balasan;
      return { choices: [{ message: { role: 'assistant', content: isi } }] };
    },
  };
}

function buatSchedulerUji(store, llm) {
  const terkirim = [];
  const scheduler = buatScheduler({ store, llm, kirimPesan: async (jid, pesan) => terkirim.push({ jid, pesan }) });
  return { scheduler, terkirim };
}

test('scheduler: pengingat yang terlewat disusulkan sampai 30 menit, tidak dobel, dan jadwal baru yang jamnya lewat mulai besok', async () => {
  const { tanggalHariIniISO, jamMenitWIB } = require('../src/waktu');
  const store = buatDb(':memory:');
  const jid = '628800@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Eka', status: 'AKTIF' });
  store.gantiSemuaJadwalUser(jid, [
    { nama_rutinitas: 'Jalan pagi', hari_pola: 'setiap_hari', jam_wib: '07:00' },
    { nama_rutinitas: 'Peregangan', hari_pola: 'setiap_hari', jam_wib: '06:00' },
  ]);
  store.db.prepare('UPDATE jadwal_user SET terakhir_terkirim = NULL').run();
  const { scheduler, terkirim } = buatSchedulerUji(store, llmPencatat());

  // 07:20: jadwal 07:00 masih disusulkan, 06:00 sudah lewat jendela
  assert.equal(await scheduler.jalankanCekPengingat(new Date('2026-12-21T07:20:00+07:00')), 1);
  assert.equal(await scheduler.jalankanCekPengingat(new Date('2026-12-21T07:25:00+07:00')), 0);
  assert.equal(terkirim.length, 1);

  // Jadwal yang dibuat setelah jamnya lewat tidak langsung dikirim hari ini
  if (jamMenitWIB() !== '00:00') {
    const j = store.tambahJadwalUser(jid, { nama_rutinitas: 'Minum air', hari_pola: 'setiap_hari', jam_wib: '00:00' });
    assert.equal(j.terakhir_terkirim, tanggalHariIniISO());
  }
  store.close();
});

test('scheduler: pengingat sadar konteks (izin dilewati tanpa AI, SKIP tidak dikirim, prompt memuat catatan & obrolan)', async () => {
  const { tanggalISO } = require('../src/waktu');
  const store = buatDb(':memory:');
  const jid = '628801@s.whatsapp.net';
  const pagi = new Date('2026-12-21T07:00:00+07:00');
  const tgl = tanggalISO(pagi);
  store.updateUser(jid, { nama: 'Eka', status: 'AKTIF' });
  store.tambahJadwalUser(jid, { nama_rutinitas: 'Jalan pagi', hari_pola: 'setiap_hari', jam_wib: '07:00' });
  store.db.prepare('UPDATE jadwal_user SET terakhir_terkirim = NULL').run();

  // 1. Sudah izin hari ini -> dilewati tanpa panggil AI, dan ditandai supaya tidak dicoba lagi
  const llmIzin = llmPencatat();
  store.catatLogHarian(jid, { tanggal: tgl, kategori: 'izin', ringkasan: 'Lagi demam' });
  const uji1 = buatSchedulerUji(store, llmIzin);
  assert.equal(await uji1.scheduler.jalankanCekPengingat(pagi), 0);
  assert.equal(llmIzin.panggilan.length, 0);
  assert.equal(store.getJadwalUser(jid)[0].terakhir_terkirim, tgl);

  // 2. AI menjawab SKIP (misal user baru cerita berhalangan) -> tidak dikirim
  store.db.prepare('DELETE FROM log_harian').run();
  store.db.prepare('UPDATE jadwal_user SET terakhir_terkirim = NULL').run();
  store.catatLogHarian(jid, { tanggal: tgl, kategori: 'olahraga', ringkasan: 'Jalan pagi 20 menit' });
  store.tambahHistory(jid, 'user', 'hari ini aku nemenin ibu di rumah sakit');
  const llmSkip = llmPencatat('SKIP');
  const uji2 = buatSchedulerUji(store, llmSkip);
  assert.equal(await uji2.scheduler.jalankanCekPengingat(pagi), 0);
  assert.equal(uji2.terkirim.length, 0);
  const prompt = llmSkip.panggilan[0].messages[0].content;
  assert.match(prompt, /Catatan user hari ini: \[olahraga\] Jalan pagi 20 menit/);
  assert.match(prompt, /User: hari ini aku nemenin ibu di rumah sakit/);
  assert.match(prompt, /balas persis: SKIP/);
  store.close();
});

test('zona waktu: pengingat mengikuti WITA/WIT user, zona ditebak dari domisili, dan tampil di prompt & kartu', async () => {
  const { terapkanUpdateProfil } = require('../src/tools');
  const { buatPromptHarian } = require('../src/prompts');
  const { buatKartuRencana } = require('../src/kartu');
  const store = buatDb(':memory:');
  const bali = '628802@s.whatsapp.net';
  const jakarta = '628803@s.whatsapp.net';
  store.updateUser(bali, { nama: 'Komang', status: 'AKTIF' });
  store.updateUser(jakarta, { nama: 'Rani', status: 'AKTIF' });

  terapkanUpdateProfil(store, bali, { domisili: 'Denpasar, Bali' });
  assert.equal(store.getUser(bali).profil.zona_waktu, 'WITA');
  terapkanUpdateProfil(store, jakarta, { domisili: 'Kalimantan' }); // ambigu -> tidak ditebak
  assert.equal(store.getUser(jakarta).profil.zona_waktu, undefined);

  for (const jid of [bali, jakarta]) {
    store.tambahJadwalUser(jid, { nama_rutinitas: 'Jalan pagi', hari_pola: 'setiap_hari', jam_wib: '07:00' });
  }
  store.db.prepare('UPDATE jadwal_user SET terakhir_terkirim = NULL').run();
  const { scheduler, terkirim } = buatSchedulerUji(store, llmPencatat());

  // 06:00 WIB = 07:00 WITA -> hanya user Bali
  assert.equal(await scheduler.jalankanCekPengingat(new Date('2026-12-21T06:00:00+07:00')), 1);
  assert.equal(terkirim[0].jid, bali);
  // 07:00 WIB -> user Jakarta; user Bali tidak dobel
  assert.equal(await scheduler.jalankanCekPengingat(new Date('2026-12-21T07:00:00+07:00')), 1);
  assert.equal(terkirim[1].jid, jakarta);

  // Zona yang disebut user menang atas tebakan domisili
  terapkanUpdateProfil(store, bali, { domisili: 'Bali', zona_waktu: 'wit' });
  assert.equal(store.getUser(bali).profil.zona_waktu, 'WIT');

  const userBali = { ...store.getUser(bali), profil: { ...store.getUser(bali).profil, zona_waktu: 'WITA' } };
  const prompt = buatPromptHarian(userBali, store.getJadwalUser(bali), [], [], { catatOtomatis: true });
  assert.match(prompt, /ZONA WAKTU USER: WITA/);
  assert.match(prompt, /07:00 WITA \(setiap_hari\)/);
  assert.match(prompt, /WAKTU SEKARANG \(waktu lokal user\): .* WITA/);
  const kartu = buatKartuRencana({ ...userBali, plan: { ringkasan_plan: 'Jalan pagi' } }, store.getJadwalUser(bali));
  assert.match(kartu, /07:00 WITA, tiap hari: Jalan pagi/);
  store.close();
});

test('scheduler: sapa lembut member yang mulai sepi, sekali per masa sepi, dan tidak saat jeda', async () => {
  const { tanggalISO } = require('../src/waktu');
  const store = buatDb(':memory:');
  const jid = '628804@s.whatsapp.net';
  const nanti = (hari) => new Date(Date.now() + hari * SATU_HARI_MS);
  store.updateUser(jid, { nama: 'Eka', status: 'AKTIF', terakhir_interaksi: tanggalISO(nanti(0)) });
  const llm = llmPencatat('Halo Eka, gimana kabarnya? Mau mulai lagi dari jalan 5 menit dulu?');
  const { scheduler, terkirim } = buatSchedulerUji(store, llm);

  assert.equal(await scheduler.jalankanSapaKendor(nanti(1)), 0); // baru 1 hari
  assert.equal(await scheduler.jalankanSapaKendor(nanti(2)), 1); // 2 hari = sehari sebelum batas Team Hore (3)
  assert.match(llm.panggilan[0].messages[0].content, /sudah 2 hari user belum ada kabar/);
  assert.equal(await scheduler.jalankanSapaKendor(nanti(3)), 0); // masa sepi yang sama tidak disapa lagi
  assert.equal(terkirim.length, 1);
  assert.match(store.getHistory(jid).at(-1).content, /Mau mulai lagi/);

  // User aktif lagi lalu sepi lagi -> boleh disapa lagi
  store.catatLogHarian(jid, { tanggal: tanggalISO(nanti(3)), kategori: 'olahraga', ringkasan: 'Jalan 10 menit' });
  assert.equal(await scheduler.jalankanSapaKendor(nanti(5)), 1);

  // Sedang jeda -> tidak disapa
  store.updateUser(jid, { jeda_sampai: tanggalISO(nanti(30)) });
  assert.equal(await scheduler.jalankanSapaKendor(nanti(10)), 0);

  // AI gagal -> pesan cadangan tetap menawarkan jeda
  store.updateUser(jid, { jeda_sampai: null, terakhir_sapa_kendor: null });
  const gagal = buatSchedulerUji(store, { panggilChat: async () => { throw new Error('down'); } });
  assert.equal(await gagal.scheduler.jalankanSapaKendor(nanti(10)), 1);
  assert.match(gagal.terkirim[0].pesan, /1\. Mulai lagi\n2\. Jeda dulu/);
  store.close();
});

test('scheduler: onboarding yang terhenti disapa sekali saja, kecuali user jelas tidak mau lanjut', async () => {
  const { tanggalISO } = require('../src/waktu');
  const store = buatDb(':memory:');
  const nanti = (hari) => new Date(Date.now() + hari * SATU_HARI_MS);
  const aktifTerhenti = '628805@s.whatsapp.net';
  const tolak = '628806@s.whatsapp.net';
  const lamaSekali = '628807@s.whatsapp.net';
  const tanpaObrolan = '628808@s.whatsapp.net';
  for (const jid of [aktifTerhenti, tolak, lamaSekali, tanpaObrolan]) {
    store.pastikanUser(jid);
    store.updateUser(jid, { terakhir_interaksi: tanggalISO(nanti(0)) });
  }
  store.updateUser(lamaSekali, { terakhir_interaksi: tanggalISO(nanti(-20)) });
  store.tambahHistory(aktifTerhenti, 'assistant', 'Kalau jam tidurmu biasanya gimana?');
  store.tambahHistory(tolak, 'user', 'stop dulu ya, nanti aku yang kabarin');
  store.tambahHistory(lamaSekali, 'user', 'halo');

  const llm = llmPencatat(({ messages }) =>
    /nanti aku yang kabarin/.test(messages[0].content) ? 'SKIP' : 'Halo! Kemarin kita lagi bahas jam tidur, lanjut kapan aja ya.',
  );
  const { scheduler, terkirim } = buatSchedulerUji(store, llm);

  assert.equal(await scheduler.jalankanSapaOnboarding(nanti(2)), 1);
  assert.deepEqual(terkirim.map((t) => t.jid), [aktifTerhenti]);
  assert.ok(store.getUser(tolak).terakhir_sapa_onboarding); // SKIP tetap ditandai, tidak dicoba lagi
  assert.equal(store.getUser(lamaSekali).terakhir_sapa_onboarding, null); // > 14 hari: dibiarkan
  assert.equal(await scheduler.jalankanSapaOnboarding(nanti(3)), 0); // tidak pernah dua kali
  store.close();
});

test('scheduler: rekap mingguan dilewati untuk rencana yang baru berjalan, dan hari izin bukan hari aktif', async () => {
  const { tanggalISO } = require('../src/waktu');
  const { buatPromptEvaluasiMingguan } = require('../src/prompts');
  const store = buatDb(':memory:');
  const baru = '628809@s.whatsapp.net';
  const lama = '628810@s.whatsapp.net';
  const minggu = new Date('2026-12-20T19:30:00+07:00');
  store.updateUser(baru, { nama: 'Baru', status: 'AKTIF', plan: { ringkasan_plan: 'x', disetujui_pada: '2026-12-18' } });
  store.updateUser(lama, { nama: 'Lama', status: 'AKTIF', plan: { ringkasan_plan: 'x', disetujui_pada: '2026-12-01' } });
  store.catatLogHarian(lama, { tanggal: '2026-12-18', kategori: 'olahraga', ringkasan: 'Jalan 20 menit' });
  store.catatLogHarian(lama, { tanggal: '2026-12-19', kategori: 'izin', ringkasan: 'Demam' });

  const ringkasan = store.hitungRingkasanKonsistensi(lama, 7, tanggalISO(minggu));
  assert.equal(ringkasan.hariTercatat, 1);
  assert.equal(ringkasan.hariIzin, 1);
  assert.match(buatPromptEvaluasiMingguan(store.getUser(lama), ringkasan, []), /1 hari izin/);

  const supBaru = '628811@s.whatsapp.net';
  const undangan = store.buatUndanganTeamHore(baru, { namaSupporter: 'Tari' });
  store.aktivasiTeamHore(undangan.kode_undangan, supBaru);

  const { scheduler, terkirim } = buatSchedulerUji(store, llmPencatat('Evaluasi mingguan kamu...'));
  assert.deepEqual(await scheduler.jalankanRekapMingguan(minggu), { totalMember: 1, totalHore: 0 });
  assert.deepEqual(terkirim.map((t) => t.jid), [lama, lama]);
  assert.match(terkirim[1].pesan, /status nomorku/); // diajak pantau status sekali setelah evaluasi pertama
  store.close();
});

test('scheduler: tugas harian jalan sekali setelah jamnya, disusulkan maks 2 jam, dan Team Hore tidak dikabari kalau member masih ngobrol', async () => {
  const { tanggalISO } = require('../src/waktu');
  const store = buatDb(':memory:');
  const member = '628812@s.whatsapp.net';
  const sup = '628813@s.whatsapp.net';
  const nanti = (hari, jam) => new Date(`${tanggalISO(new Date(Date.now() + hari * SATU_HARI_MS))}T${jam}:00+07:00`);
  store.updateUser(member, { nama: 'Eka', status: 'AKTIF', terakhir_interaksi: tanggalISO(nanti(0, '12:00')) });
  const undangan = store.buatUndanganTeamHore(member, { namaSupporter: 'Sari', batasHariKendor: 3 });
  store.aktivasiTeamHore(undangan.kode_undangan, sup);

  // Hari ke-2, 23:00 (lewat 2 jam dari 20:30) -> tidak disusulkan, biar tidak kirim larut malam
  const uji1 = buatSchedulerUji(store, llmPencatat('Halo Eka, gimana kabarnya?'));
  await uji1.scheduler.jalankanPutaran(nanti(2, '23:00'));
  assert.equal(uji1.terkirim.length, 0);

  // Hari ke-2, 21:00 -> sapa member; putaran berikutnya di hari yang sama tidak mengulang
  const uji2 = buatSchedulerUji(store, llmPencatat('Halo Eka, gimana kabarnya?'));
  await uji2.scheduler.jalankanPutaran(nanti(2, '21:00'));
  await uji2.scheduler.jalankanPutaran(nanti(2, '21:01'));
  assert.deepEqual(uji2.terkirim.map((t) => t.jid), [member]);

  // Member membalas di hari ke-3 tanpa lapor aktivitas -> hari ke-4 Team Hore belum dikabari
  store.updateUser(member, { terakhir_interaksi: tanggalISO(nanti(3, '12:00')) });
  assert.equal(await uji2.scheduler.jalankanCekKendorTeamHore(nanti(4, '20:30')), 0);
  // Diam 3 hari setelahnya -> baru dikabari
  assert.equal(await uji2.scheduler.jalankanCekKendorTeamHore(nanti(6, '20:30')), 1);
  store.close();
});

// ========== LLM: KENDALI REASONING & EKSTRAKTOR TANPA KEHILANGAN INFO ==========

function clientPalsu(respons) {
  const payloads = [];
  return {
    payloads,
    chat: {
      completions: {
        async create(payload) {
          payloads.push(payload);
          const r = respons[Math.min(payloads.length - 1, respons.length - 1)];
          if (r instanceof Error) throw r;
          return r;
        },
      },
    },
  };
}

const AI_UJI = { modelSmart: 'smart-x', modelCheap: 'cheap-x', modelMedia: 'media-x', reasoning: { cheap: 'none' } };
const jawab = (content, finish = 'stop') => ({ choices: [{ finish_reason: finish, message: { role: 'assistant', content } }] });

test('llm: reasoning_effort dikirim sesuai tier, dan model yang menolaknya otomatis diulang tanpa parameter itu', async () => {
  const { buatClientAi } = require('../src/llm');
  const client = clientPalsu([jawab('ok'), jawab('ok')]);
  const llm = buatClientAi(AI_UJI, { client });
  await llm.panggilChat({ tier: 'cheap', messages: [] });
  await llm.panggilChat({ tier: 'smart', messages: [] });
  assert.equal(client.payloads[0].reasoning_effort, 'none');
  assert.equal(client.payloads[1].reasoning_effort, undefined);

  const tolak = Object.assign(new Error('unsupported parameter: reasoning_effort'), { status: 400 });
  const client2 = clientPalsu([tolak, jawab('ok'), jawab('ok lagi')]);
  const llm2 = buatClientAi(AI_UJI, { client: client2 });
  const res = await llm2.panggilChat({ tier: 'cheap', messages: [] });
  assert.equal(res.choices[0].message.content, 'ok');
  assert.equal(client2.payloads[1].reasoning_effort, undefined);
  await llm2.panggilChat({ tier: 'cheap', messages: [] });
  assert.equal(client2.payloads.length, 3); // tidak dicoba lagi dengan reasoning_effort
  assert.equal(client2.payloads[2].reasoning_effort, undefined);

  // Error 400 lain (bukan soal reasoning) tetap dilempar
  const rusak = Object.assign(new Error('messages invalid'), { status: 400 });
  const llm3 = buatClientAi(AI_UJI, { client: clientPalsu([rusak, rusak]) });
  await assert.rejects(llm3.panggilChat({ tier: 'cheap', messages: [] }), /messages invalid/);
});

test('llm: jawaban kosong karena token habis untuk reasoning diulang sekali dengan batas lebih besar', async () => {
  const { buatClientAi } = require('../src/llm');
  const client = clientPalsu([jawab('', 'length'), jawab('{"nama":"Dimas"}')]);
  const llm = buatClientAi(AI_UJI, { client });
  const res = await llm.panggilChat({ tier: 'cheap', messages: [], maxTokens: 700 });
  assert.equal(res.choices[0].message.content, '{"nama":"Dimas"}');
  assert.equal(client.payloads[1].max_tokens, 2100);

  // Terpotong tapi sudah ada isi -> tidak diulang
  const client2 = clientPalsu([jawab('Halo, lagi', 'length')]);
  await buatClientAi(AI_UJI, { client: client2 }).panggilChat({ tier: 'cheap', messages: [], maxTokens: 700 });
  assert.equal(client2.payloads.length, 1);
});

test('ekstraktor: teks profil digabung tanpa menimpa info lama, koreksi lewat "ganti", dan goals mirip tidak dobel', async () => {
  const { gabungTeksProfil, rakitDenganProfilLama, buatEkstraktorProfil } = require('../src/ekstraktor');
  const { gabungDaftar } = require('../src/tools');

  assert.equal(gabungTeksProfil('tidur jam 1, bangun jam 6', 'weekend tidur sampai siang'), 'tidur jam 1, bangun jam 6; weekend tidur sampai siang');
  assert.equal(gabungTeksProfil('tidur jam 1', 'Tidur jam 1, weekend sampai siang'), 'Tidur jam 1, weekend sampai siang'); // sudah ringkasan gabungan
  assert.equal(gabungTeksProfil('tidur jam 1, weekend sampai siang', 'weekend sampai siang'), 'tidur jam 1, weekend sampai siang'); // tidak ada info baru
  const panjang = gabungTeksProfil(`${'a'.repeat(250)}; ${'b'.repeat(120)}`, 'c'.repeat(100));
  assert.ok(panjang.length <= 400);
  assert.ok(panjang.endsWith('c'.repeat(100))); // info terbaru dipertahankan, yang paling lama dibuang

  const hasil = rakitDenganProfilLama(
    { kesibukan: 'sering lembur', domisili: 'Bekasi', hambatan: 'malas' },
    { ganti: { kesibukan: 'kerja kantor, sudah tidak lembur' } },
    { kesibukan: 'kerja kantor', domisili: 'Jakarta', hambatan: 'malas' },
  );
  assert.equal(hasil.kesibukan, 'kerja kantor, sudah tidak lembur'); // koreksi menggantikan
  assert.equal(hasil.domisili, 'Bekasi'); // field identitas diganti biasa
  assert.equal(hasil.hambatan, undefined); // tidak ada yang berubah

  assert.deepEqual(gabungDaftar(['mengecilkan perut buncit'], ['Mengecilkan perut buncit (prioritas utama)', 'tidur cukup']), [
    'mengecilkan perut buncit',
    'tidur cukup',
  ]);

  // Alur penuh: pola tidur lama tetap ada setelah info weekend masuk
  const store = buatDb(':memory:');
  const jid = '628900@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dimas', profil: { pola_makan_minum_tidur: 'tidur jam 1, ngemil gorengan saat lembur' } });
  const llm = llmPencatat('{"pola_makan_minum_tidur": "weekend tidur sampai siang", "kondisi_fisik_dan_cedera": "lutut kiri pernah cedera"}');
  await buatEkstraktorProfil({ llm, store }).jalankan({ jid, teksUser: 'weekend tidur sampe siang, lutut kiri pernah cedera', balasan: 'ok' });
  const p = store.getUser(jid).profil;
  assert.equal(p.pola_makan_minum_tidur, 'tidur jam 1, ngemil gorengan saat lembur; weekend tidur sampai siang');
  assert.equal(p.kondisi_fisik_dan_cedera, 'lutut kiri pernah cedera');
  assert.equal(llm.panggilan[0].maxTokens, 1200);
  assert.match(llm.panggilan[0].messages[0].content, /objek "ganti"/);
  store.close();
});

function llmBerurutan(langkah) {
  const panggilan = [];
  return {
    panggilan,
    async panggilChat(arg) {
      panggilan.push(JSON.parse(JSON.stringify(arg.messages)));
      const l = langkah[Math.min(panggilan.length - 1, langkah.length - 1)];
      const message = typeof l === 'string'
        ? { role: 'assistant', content: l }
        : { role: 'assistant', content: null, tool_calls: [{ id: `tc_${panggilan.length}`, type: 'function', function: { name: l.tool, arguments: JSON.stringify(l.args) } }] };
      return { choices: [{ message }] };
    },
  };
}

test('agent: janji "nanti aku ingetin" saat susun rencana tanpa simpan_plan_user ditegur sampai rencana benar-benar tersimpan', async () => {
  const store = buatDb(':memory:');
  const jid = '628901@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dimas', profil: { jenis_kelamin: 'L', kondisi_fisik_dan_cedera: 'lutut kiri pernah cedera', _tahap: 'SUSUN_RENCANA' } });
  const llm = llmBerurutan([
    'Sip, mantap! Nanti aku ingetin pas jamnya ya, Mas Dimas.',
    { tool: 'simpan_plan_user', args: { ringkasan_plan: 'Jalan siang 15 menit', daftar_jadwal: [{ nama_rutinitas: 'Jalan siang', hari_pola: 'hari_kerja', jam_wib: '12:30' }] } },
    'Siap, ringkasannya di atas ya. Mau ajak 1 orang jadi Team Hore?',
  ]);
  const agent = buatAgent({ store, llm });
  const balasan = await agent.prosesPesan({ jid, teks: 'boleh setuju, jam 12.30 senin sampe jumat ya' });
  assert.equal(llm.panggilan.length, 3);
  assert.match(llm.panggilan[1].at(-1).content, /\[PESAN SISTEM\].*BELUM aktif/s);
  assert.equal(store.getUser(jid).status, 'AKTIF');
  assert.match(balasan[0], /Rencana Dimas/);
  store.close();
});

test('agent: harian, user minta diingatkan tapi AI cuma berjanji tanpa tambah_jadwal -> ditegur; tanpa permintaan tidak ditegur', async () => {
  const store = buatDb(':memory:');
  const jid = '628902@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dimas', status: 'AKTIF' });
  const llm = llmBerurutan([
    'Siap, nanti aku ingetin jam 3 sore ya!',
    { tool: 'tambah_jadwal', args: { nama_rutinitas: 'Minum air', hari_pola: 'setiap_hari', jam_wib: '15:00' } },
    'Beres, pengingat minum air jam 15:00 tiap hari sudah terpasang.',
  ]);
  const agent = buatAgent({ store, llm });
  await agent.prosesPesan({ jid, teks: 'ingetin aku minum air jam 3 sore ya' });
  assert.equal(llm.panggilan.length, 3);
  assert.equal(store.getJadwalUser(jid).length, 1);

  // Ucapan biasa tanpa minta pengingat: janji soal jadwal yang sudah ada tidak memicu teguran
  const llm2 = llmBerurutan(['Sama-sama! Besok nanti aku ingetin lagi jam 3 ya.']);
  const agent2 = buatAgent({ store, llm: llm2 });
  await agent2.prosesPesan({ jid, teks: 'makasih ya' });
  assert.equal(llm2.panggilan.length, 1);
  store.close();
});

test('agent: AI yang cuma menarasikan "aku siapin pengingatnya ya" ditegur, tapi tawaran berupa pertanyaan tidak', async () => {
  const store = buatDb(':memory:');
  const jid = '628903@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dimas', profil: { jenis_kelamin: 'L', kondisi_fisik_dan_cedera: 'aman', _tahap: 'SUSUN_RENCANA' } });
  const llm = llmBerurutan([
    'Sip! Biar nggak lupa, aku siapin pengingatnya ya.\n\n*(Tunggu sebentar ya, aku simpan dulu jadwalnya)*',
    { tool: 'simpan_plan_user', args: { ringkasan_plan: 'Jalan siang', daftar_jadwal: [{ nama_rutinitas: 'Jalan siang', hari_pola: 'hari_kerja', jam_wib: '12:30' }] } },
    'Beres ya!',
  ]);
  await buatAgent({ store, llm }).prosesPesan({ jid, teks: 'jalan santai aman kok' });
  assert.equal(llm.panggilan.length, 3);
  assert.equal(store.getUser(jid).status, 'AKTIF');

  const jid2 = '628904@s.whatsapp.net';
  store.updateUser(jid2, { nama: 'Rina', profil: { jenis_kelamin: 'P', kondisi_fisik_dan_cedera: 'aman', _tahap: 'SUSUN_RENCANA' } });
  const llm2 = llmBerurutan(['Jalan pagi 15 menit cocok banget buat Rina. Mau aku pasangin pengingat jam berapa?']);
  await buatAgent({ store, llm: llm2 }).prosesPesan({ jid: jid2, teks: 'boleh juga tuh' });
  assert.equal(llm2.panggilan.length, 1); // pertanyaan/tawaran bukan klaim
  store.close();
});

test('tools: jeda bisa dijadwalkan mulai nanti ("minggu depan cuti seminggu"), pengingat tetap jalan sampai hari mulai', async () => {
  const { buatEksekutorTools } = require('../src/tools');
  const { buatPromptHarian } = require('../src/prompts');
  const { sedangJeda, jedaTerjadwal } = require('../src/db');
  const { tanggalISO, tanggalMundurISO } = require('../src/waktu');
  const store = buatDb(':memory:');
  const tools = buatEksekutorTools(store);
  const jid = '628905@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dimas', status: 'AKTIF' });
  store.tambahJadwalUser(jid, { nama_rutinitas: 'Jalan siang', hari_pola: 'setiap_hari', jam_wib: '12:30' });

  const mulai = tanggalMundurISO(-6);
  const hasil = await tools.jeda_pendampingan({ mulai_tanggal: mulai, jumlah_hari: 7 }, { jid });
  assert.equal(hasil.ok, true);
  assert.equal(hasil.jeda_mulai, mulai);
  assert.equal(hasil.jeda_sampai, tanggalMundurISO(-12));
  assert.match(hasil.catatan, /pengingat tetap jalan/);

  const user = store.getUser(jid);
  assert.equal(sedangJeda(user), false);
  assert.equal(jedaTerjadwal(user), true);
  assert.equal(sedangJeda(user, mulai), true);
  assert.equal(sedangJeda(user, tanggalMundurISO(-13)), false);
  assert.match(buatPromptHarian(user, [], [], [], { catatOtomatis: true }), /JEDA TERJADWAL mulai/);

  // Scheduler: hari ini masih dikirim, di tengah masa jeda tidak
  const { scheduler } = buatSchedulerUji(store, llmPencatat('Halo Dimas, waktunya jalan siang.'));
  const siang = (tgl) => new Date(`${tgl}T12:30:00+07:00`);
  store.db.prepare('UPDATE jadwal_user SET terakhir_terkirim = NULL').run();
  assert.equal(await scheduler.jalankanCekPengingat(siang(tanggalISO(new Date()))), 1);
  assert.equal(await scheduler.jalankanCekPengingat(siang(tanggalMundurISO(-8))), 0);

  // Tanggal mulai di masa lalu atau sampai sebelum mulai ditolak
  assert.equal((await tools.jeda_pendampingan({ mulai_tanggal: '2020-01-01' }, { jid })).ok, false);
  assert.equal((await tools.jeda_pendampingan({ mulai_tanggal: mulai, sampai_tanggal: tanggalMundurISO(-1) }, { jid })).ok, false);

  // "lanjut" membatalkan jeda yang sudah dijadwalkan
  const batal = await tools.lanjutkan_pendampingan({}, { jid });
  assert.equal(batal.jumlah_jadwal_aktif, 1);
  assert.equal(jedaTerjadwal(store.getUser(jid)), false);
  store.close();
});

test('profil: nama disimpan tanpa sapaan walau AI mengirim "Mas Dimas"', async () => {
  const { buatEksekutorTools, terapkanUpdateProfil } = require('../src/tools');
  const store = buatDb(':memory:');
  const tools = buatEksekutorTools(store);
  const jid = '628906@s.whatsapp.net';
  terapkanUpdateProfil(store, jid, { nama: 'Mas Dimas', panggilan: 'Mas Dimas' });
  assert.equal(store.getUser(jid).nama, 'Dimas');
  await tools.simpan_plan_user(
    { nama: 'Bu Rina', jenis_kelamin: 'P', kondisi_fisik_dan_cedera: 'aman', ringkasan_plan: 'x', daftar_jadwal: [], tanpa_pengingat: true },
    { jid },
  );
  assert.equal(store.getUser(jid).nama, 'Rina');
  await tools.simpan_profil_sementara({ nama: 'Kak' }, { jid }); // sapaan saja bukan nama
  assert.equal(store.getUser(jid).nama, 'Rina');
  store.close();
});

test('waktu: tebak tanggal mulai jeda dari ucapan user, tanpa salah tangkap tanggal akhir', () => {
  const { tebakTanggalMulaiDariTeks, patokanTanggal } = require('../src/waktu');
  const selasa = '2026-12-22';
  const kasus = {
    'minggu depan aku cuti mudik seminggu, jeda dulu ya': '2026-12-28',
    'besok aku opname, jeda 3 hari': '2026-12-23',
    'mulai besok jeda ya': '2026-12-23',
    'lusa berangkat': '2026-12-24',
    'mulai jumat aku libur': '2026-12-25',
    'tanggal 28 aku cuti': '2026-12-28',
    'tanggal 5 aku cuti': '2027-01-05',
    'bulan depan puasa': '2027-01-01',
    'jeda dulu sampai minggu depan': null,
    'jeda sampai tanggal 28': null,
    'jeda dulu ya, besok aku kabarin': null,
    'jeda dulu, minggu depan aku mulai lagi': null,
    'mulai jumat aku aktif lagi': null,
    'jeda dulu ya lagi sakit': null,
    'seminggu ini sibuk, jeda dulu': null,
  };
  for (const [teks, harapan] of Object.entries(kasus)) {
    assert.equal(tebakTanggalMulaiDariTeks(teks, selasa), harapan, teks);
  }
  assert.equal(patokanTanggal(selasa), 'besok 2026-12-23, lusa 2026-12-24, Senin depan (awal minggu depan) 2026-12-28');
});

test('tools: jeda memakai tanggal mulai dari ucapan user kalau AI lupa mengisi mulai_tanggal', async () => {
  const { buatEksekutorTools } = require('../src/tools');
  const { buatPromptHarian } = require('../src/prompts');
  const { tebakTanggalMulaiDariTeks } = require('../src/waktu');
  const store = buatDb(':memory:');
  const tools = buatEksekutorTools(store);
  const jid = '628907@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dimas', status: 'AKTIF' });
  const teksUser = 'minggu depan aku cuti mudik seminggu, jeda dulu ya';
  const hasil = await tools.jeda_pendampingan({ jumlah_hari: 7 }, { jid, teksUser });
  assert.equal(hasil.jeda_mulai, tebakTanggalMulaiDariTeks(teksUser));
  assert.match(hasil.catatan, /diisi otomatis/);
  // mulai_tanggal dari AI tetap dihormati
  const tegas = await tools.jeda_pendampingan({ mulai_tanggal: hasil.jeda_sampai, jumlah_hari: 1 }, { jid, teksUser });
  assert.equal(tegas.jeda_mulai, hasil.jeda_sampai);
  assert.match(buatPromptHarian(store.getUser(jid), [], [], [], {}), /PATOKAN TANGGAL: besok \d{4}-\d{2}-\d{2}, lusa/);
  store.close();
});

test('agent: koreksi jeda yang cuma ditulis tanpa jeda_pendampingan ditegur sampai jedanya benar-benar diubah', async () => {
  const { tebakTanggalMulaiDariTeks } = require('../src/waktu');
  const { sedangJeda, jedaTerjadwal } = require('../src/db');
  const store = buatDb(':memory:');
  const jid = '628908@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dimas', status: 'AKTIF' });
  const teks = 'eh maksudku jedanya mulai minggu depan ya, minggu ini aku masih ngantor';
  const mulai = tebakTanggalMulaiDariTeks(teks);
  // Jeda terlanjur dipasang mulai hari ini sampai Senin depan, padahal user maksudnya minggu depan
  store.jedaPendampingan(jid, mulai);
  assert.equal(sedangJeda(store.getUser(jid)), true);
  const llm = llmBerurutan([
    'Oh iya, maaf, aku koreksi ya. Jadi minggu ini pengingatnya tetap jalan, jedanya baru mulai Senin depan ya.',
    { tool: 'jeda_pendampingan', args: { mulai_tanggal: mulai, jumlah_hari: 7 } },
    'Beres, jedanya aku geser mulai Senin depan. Minggu ini pengingat tetap jalan ya.',
  ]);
  const agent = buatAgent({ store, llm });
  await agent.prosesPesan({ jid, teks });
  assert.equal(llm.panggilan.length, 3);
  assert.match(llm.panggilan[1].at(-1).content, /\[PESAN SISTEM\].*jeda_pendampingan/s);
  const user = store.getUser(jid);
  assert.equal(user.jeda_mulai, mulai);
  assert.equal(sedangJeda(user), false);
  assert.equal(jedaTerjadwal(user), true);

  // Pertanyaan balik soal jeda bukan klaim, jadi tidak ditegur
  const llm2 = llmBerurutan(['Boleh. Jedanya mau mulai kapan, minggu ini atau minggu depan?']);
  await buatAgent({ store, llm: llm2 }).prosesPesan({ jid, teks: 'kayaknya aku mau jeda dulu deh' });
  assert.equal(llm2.panggilan.length, 1);
  store.close();
});

test('agent: "aku benerin jadi 20 menit" tanpa ubah_log ditegur sampai lognya benar-benar diubah; tanpa koreksi dari user tidak ditegur', async () => {
  const store = buatDb(':memory:');
  const jid = '628909@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dimas', status: 'AKTIF' });
  const log = store.catatLogHarian(jid, { kategori: 'olahraga', ringkasan: 'Jalan kaki 15 menit', data: { durasi_menit: 15 } });
  const llm = llmBerurutan([
    'Oke, aku benerin jadi 20 menit ya, Mas Dimas. Makin mantap!',
    { tool: 'ubah_log', args: { log_id: log.id, ringkasan: 'Jalan kaki 20 menit', data: { durasi_menit: 20 } } },
    'Sudah aku benerin jadi 20 menit ya.',
  ]);
  await buatAgent({ store, llm }).prosesPesan({ jid, teks: 'eh salah, 20 menit deh bukan 15' });
  assert.equal(llm.panggilan.length, 3);
  assert.match(llm.panggilan[1].at(-1).content, /\[PESAN SISTEM\].*ubah_log/s);
  assert.equal(store.getLogRentang(jid, 1)[0].data.durasi_menit, 20);

  // User tidak mengoreksi apa pun: kalimat "aku ubah" berupa saran tidak memicu teguran
  const llm2 = llmBerurutan(['Mantap! Besok kalau mau, aku ubah jamnya jadi lebih pagi juga bisa kok.']);
  await buatAgent({ store, llm: llm2 }).prosesPesan({ jid, teks: 'makasih ya' });
  assert.equal(llm2.panggilan.length, 1);
  store.close();
});

test('jadwal: pengingat yang jamnya hari ini sudah lewat ditandai di STATE dan hasil tool, supaya AI tidak janji "nanti siang"', async () => {
  const { buatEksekutorTools } = require('../src/tools');
  const { buatPromptHarian } = require('../src/prompts');
  const { jamMenitWIB } = require('../src/waktu');
  if (jamMenitWIB() === '00:00') return;
  const store = buatDb(':memory:');
  const tools = buatEksekutorTools(store);
  const jid = '628910@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dimas', status: 'AKTIF' });
  const lewat = await tools.tambah_jadwal({ nama_rutinitas: 'Minum air', hari_pola: 'setiap_hari', jam_wib: '00:00' }, { jid });
  assert.match(lewat.catatan, /00:00 hari ini sudah lewat/);
  const prompt = buatPromptHarian(store.getUser(jid), store.getJadwalUser(jid), [], [], {});
  assert.match(prompt, /00:00 WIB .*HARI INI SUDAH LEWAT/);

  // Jadwal yang masih akan datang hari ini tidak diberi tanda
  if (jamMenitWIB() < '23:59') {
    const nanti = await tools.tambah_jadwal({ nama_rutinitas: 'Tidur', hari_pola: 'setiap_hari', jam_wib: '23:59' }, { jid });
    assert.doesNotMatch(nanti.catatan, /sudah lewat/);
    assert.match(nanti.catatan, /23:59 \(hari ini\)/);
    assert.doesNotMatch(buatPromptHarian(store.getUser(jid), store.getJadwalUser(jid), [], [], {}), /23:59 WIB [^\n]*SUDAH LEWAT/);
  }
  store.close();
});

test('agent: kartu rencana ikut dihitung, total balasan tetap maksimal 2 bubble', async () => {
  const store = buatDb(':memory:');
  const jid = '628911@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dimas', profil: { jenis_kelamin: 'L', kondisi_fisik_dan_cedera: 'aman', _tahap: 'SUSUN_RENCANA' } });
  const llm = llmBerurutan([
    { tool: 'simpan_plan_user', args: { ringkasan_plan: 'Jalan siang 15 menit', daftar_jadwal: [{ nama_rutinitas: 'Jalan siang', hari_pola: 'hari_kerja', jam_wib: '12:30' }] } },
    'Sip, rencananya udah tersimpan ya.\n\nRingkasannya ada di atas.\n\nOh ya, mau ajak satu orang jadi Team Hore?\n\nAtau nanti dulu juga boleh.',
  ]);
  const balasan = await buatAgent({ store, llm }).prosesPesan({ jid, teks: 'oke setuju, kunci aja' });
  assert.equal(balasan.length, 2);
  assert.match(balasan[0], /Rencana Dimas/);
  assert.match(balasan[1], /Team Hore\?\n\nAtau nanti dulu/);
  store.close();
});

test('prompt grill me: panggilan cukup ditanya sekali di sapaan pembuka, giliran berikutnya tidak menanyakannya lagi', () => {
  const { buatPromptGrillMe } = require('../src/prompts');
  const store = buatDb(':memory:');
  const jid = '628912@s.whatsapp.net';
  store.pastikanUser(jid, null);
  const user = store.updateUser(jid, { profil: { nama_wa: 'Dimas' } });
  const prompt = buatPromptGrillMe(user, false, { catatOtomatis: true });
  assert.match(prompt, /JANGAN tanyakan lagi/);
  assert.match(prompt, /cuma menyebut nama, langsung sapa dengan Mas \+ nama/);
  assert.doesNotMatch(prompt, /YANG MASIH PERLU DIGALI[^\n]*panggilan/);
  store.close();
});

test('team hore: contoh calon Team Hore netral, tidak menebak status hubungan user', async () => {
  const { buatPromptOnboarding } = require('../src/prompts');
  const { TOOLS_ONBOARDING, TOOLS_HARIAN, buatEksekutorTools } = require('../src/tools');
  const store = buatDb(':memory:');
  const jid = '628913@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Dimas', profil: { jenis_kelamin: 'L', kondisi_fisik_dan_cedera: 'aman', _tahap: 'SUSUN_RENCANA' } });
  const prompt = buatPromptOnboarding(store.getUser(jid));
  assert.match(prompt, /keluarga, sahabat, atau teman kantor.*jangan sebut istri, suami, atau pacar/s);

  // Contoh di schema tool tidak lagi menanamkan "istri"/"pasangan"
  const semuaDeskripsi = JSON.stringify([...TOOLS_ONBOARDING, ...TOOLS_HARIAN]);
  assert.doesNotMatch(semuaDeskripsi, /\\"(?:istri|suami|pacar|pasangan)\\"/);

  // Catatan setelah rencana tersimpan (tepat sebelum AI menawarkan Team Hore) ikut membawa aturan contoh netral
  const tools = buatEksekutorTools(store);
  const hasil = await tools.simpan_plan_user(
    { ringkasan_plan: 'Jalan siang 15 menit', kondisi_fisik_dan_cedera: 'aman', daftar_jadwal: [{ nama_rutinitas: 'Jalan siang', hari_pola: 'hari_kerja', jam_wib: '12:30' }] },
    { jid },
  );
  assert.equal(hasil.ok, true);
  assert.match(hasil.catatan, /jangan sebut istri, suami, atau pacar/);
  store.close();
});

// ========== TEAM HORE: SATU UNDANGAN UNTUK BANYAK ORANG & ALUR JADI MEMBER ==========

test('team hore: satu undangan dipakai banyak orang tanpa saling menggeser, klik ulang tidak mengabari member lagi', async () => {
  const store = buatDb(':memory:');
  const [member, a, b] = ['628920', '628921', '628922'].map((n) => `${n}@s.whatsapp.net`);
  store.updateUser(member, { nama: 'Hadi', status: 'AKTIF' });
  const undangan = store.buatUndanganTeamHore(member);
  assert.equal(store.buatUndanganTeamHore(member).kode_undangan, undangan.kode_undangan); // link yang sama dipakai terus
  assert.equal(store.getTeamHoreMember(member).length, 0); // undangan yang belum diklik bukan Team Hore

  const notif = [];
  const agent = buatAgent({ store, llm: llmTakBolehDipanggil(), kirimNotifKeJid: async (jid, pesan) => notif.push({ jid, pesan }) });
  const teks = `Halo Vita, aku siap jadi Team Hore-nya Hadi! (${undangan.kode_undangan})`;
  await agent.prosesPesan({ jid: a, teks, namaPengirim: 'Siti 🔥' });
  await agent.prosesPesan({ jid: b, teks, namaPengirim: '~Toko Berkah' });
  assert.deepEqual(store.getTeamHoreMember(member).map((t) => t.supporter_jid).sort(), [a, b]);
  assert.match(notif[0].pesan, /\*Siti\*/);
  assert.match(notif[1].pesan, /Satu orang/); // nama toko tidak dipakai sebagai nama orang

  const ulang = await agent.prosesPesan({ jid: a, teks, namaPengirim: 'Siti 🔥' });
  assert.match(ulang[0], /udah jadi \*Team Hore\*/);
  assert.equal(notif.length, 2);
  store.close();
});

test('team hore: dikeluarkan member mematikan link lama, berhenti sendiri boleh gabung lagi', () => {
  const store = buatDb(':memory:');
  const [member, a, b] = ['628923', '628924', '628925'].map((n) => `${n}@s.whatsapp.net`);
  store.updateUser(member, { nama: 'Hadi', status: 'AKTIF' });
  const kode = store.buatUndanganTeamHore(member).kode_undangan;

  const relB = store.aktivasiTeamHore(kode, b, 'Rudi').relasi;
  assert.equal(store.nonaktifkanTeamHore(relB.id, b), true); // Rudi berhenti sendiri
  assert.equal(store.aktivasiTeamHore(kode, b, 'Rudi').ok, true);

  const relA = store.aktivasiTeamHore(kode, a, 'Siti').relasi;
  assert.equal(store.nonaktifkanTeamHore(relA.id, '628999@s.whatsapp.net'), false); // orang lain tidak bisa mengeluarkan
  assert.equal(store.nonaktifkanTeamHore(relA.id, member), true);
  assert.deepEqual(store.aktivasiTeamHore(kode, a), { ok: false, alasan: 'SUDAH_NONAKTIF' });
  assert.deepEqual(store.getTeamHoreMember(member).map((t) => t.supporter_jid), [b]); // yang lain tidak ikut terputus
  const kodeBaru = store.buatUndanganTeamHore(member).kode_undangan;
  assert.notEqual(kodeBaru, kode);
  assert.equal(store.aktivasiTeamHore(kodeBaru, a).ok, true);
  store.close();
});

test('team hore: kenalan, kartu kontak, info komunitas, lalu mulai program sendiri tanpa mengulang nama', async () => {
  const store = buatDb(':memory:');
  const [member, sup] = ['628926', '628927'].map((n) => `${n}@s.whatsapp.net`);
  store.updateUser(member, { nama: 'Hadi', status: 'AKTIF' });
  store.aktivasiTeamHore(store.buatUndanganTeamHore(member).kode_undangan, sup);
  const llm = llmBerurutan([
    { tool: 'simpan_data_team_hore', args: { nama: 'Mbak Siti', hubungan: 'adik' } },
    'Salam kenal, Siti! Mau tahu lebih banyak soal aku dan komunitas ini nggak?',
    { tool: 'kirim_info_energi_sehat', args: {} },
    'Kita mulai hari ini yuk, siap?',
    { tool: 'mulai_program_sendiri', args: {} },
    'Asik! Apa yang paling pengen dibenahi?',
  ]);
  const disimpan = [];
  const agent = buatAgent({ store, llm, simpanKontak: async (jid, nama) => Boolean(disimpan.push({ jid, nama })) });

  const kenalan = await agent.prosesPesan({ jid: sup, teks: 'aku Siti, adiknya' });
  const [relasi] = store.getMemberYangDidukung(sup);
  assert.equal(relasi.nama_supporter, 'Siti');
  assert.equal(relasi.hubungan, 'adik');
  assert.equal(kenalan.length, 2);
  assert.match(kenalan[0].kontak.nama, /Energi Sehat/);
  assert.match(kenalan[1], /^👆 Simpan nomorku[\s\S]*Salam kenal/);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(disimpan, [{ jid: sup, nama: 'Siti (Energi Sehat)' }]);

  const info = await agent.prosesPesan({ jid: sup, teks: 'boleh, ceritain dong' });
  assert.match(info[0], /Elowrie[\s\S]*status nomorku/);
  assert.doesNotMatch(info[0], /channel|https?:/);
  assert.equal(info.filter((p) => typeof p !== 'string').length, 0); // kartu kontak hanya sekali

  await agent.prosesPesan({ jid: sup, teks: 'mau dong' });
  const user = store.getUser(sup);
  assert.equal(user.status, 'ONBOARDING');
  assert.equal(user.nama, 'Siti');
  assert.equal(store.getHistory(sup).length, 2); // giliran sebagai Team Hore tidak dihitung sebagai sesi kenalan
  assert.equal(store.getMemberYangDidukung(sup).length, 1); // tetap Team Hore-nya Hadi
  store.close();
});

test('team hore: "stop" langsung berhenti tanpa AI, dan minta berhenti dengan kalimat bebas tidak lolos tanpa tool', async () => {
  const store = buatDb(':memory:');
  const [member, sup] = ['628928', '628929'].map((n) => `${n}@s.whatsapp.net`);
  store.updateUser(member, { nama: 'Hadi', status: 'AKTIF' });
  const kode = store.buatUndanganTeamHore(member).kode_undangan;
  store.aktivasiTeamHore(kode, sup, 'Siti');
  for (const teks of ['stop', 'berhenti dong', 'jangan kirim lagi ya']) {
    store.aktivasiTeamHore(kode, sup, 'Siti');
    const balasan = await buatAgent({ store, llm: llmTakBolehDipanggil() }).prosesPesan({ jid: sup, teks });
    assert.match(balasan[0], /nggak kirim kabar/);
    assert.equal(store.getMemberYangDidukung(sup).length, 0, teks);
  }

  store.aktivasiTeamHore(kode, sup, 'Siti');
  const llm = llmBerurutan(['Oke, aku nggak kabarin lagi ya.', { tool: 'berhenti_team_hore', args: {} }, 'Siap, makasih ya!']);
  await buatAgent({ store, llm }).prosesPesan({ jid: sup, teks: 'kayaknya aku nggak usah dikabarin deh, lagi sibuk banget' });
  assert.equal(store.getMemberYangDidukung(sup).length, 0);
  store.close();
});

test('agent: kartu kontak dikirim sekali setelah user membalas sapaan, tapi tidak saat ada tanda bahaya', async () => {
  const store = buatDb(':memory:');
  const jid = '628930@s.whatsapp.net';
  const agent = buatAgent({ store, llm: llmPencatat('Siap, Bang Hadi! Lagi pengen benahi apa?') });
  await agent.prosesPesan({ jid, teks: 'halo' });
  const bahaya = await agent.prosesPesan({ jid, teks: 'dada kiriku nyeri banget sampai sesak napas' });
  assert.ok(bahaya.every((p) => typeof p === 'string'));
  const kedua = await agent.prosesPesan({ jid, teks: 'Bang Hadi' });
  assert.equal(kedua.filter((p) => p.kontak).length, 1);
  assert.equal(kedua.length, 2);
  const ketiga = await agent.prosesPesan({ jid, teks: 'pengen lari 5K' });
  assert.equal(ketiga.filter((p) => p.kontak).length, 0);
  store.close();
});

test('wa: kartu kontak memakai nomor akun yang tersambung, bukan nomor di .env', () => {
  const { susunKontenWa } = require('../src/wa');
  const pesan = { kontak: { nama: 'Vita Energi Sehat', organisasi: 'Energi Sehat', nomor: '620000' } };
  assert.deepEqual(susunKontenWa('halo'), { text: 'halo' });
  assert.match(susunKontenWa(pesan, '6281234:7@s.whatsapp.net').contacts.contacts[0].vcard, /waid=6281234:\+6281234/);
  assert.match(susunKontenWa(pesan, '').contacts.contacts[0].vcard, /waid=620000:/);
});

test('scheduler: member yang lama diam tidak terus dikirimi, dan Team Hore dikabari maksimal 2 kali per masa sepi', async () => {
  const { tanggalISO } = require('../src/waktu');
  const store = buatDb(':memory:');
  const [member, sup] = ['628931', '628932'].map((n) => `${n}@s.whatsapp.net`);
  const nanti = (hari, jam) => new Date(`${tanggalISO(new Date(Date.now() + hari * SATU_HARI_MS))}T${jam}:00+07:00`);
  store.updateUser(member, { nama: 'Hadi', status: 'AKTIF', terakhir_interaksi: tanggalISO(nanti(0, '12:00')) });
  store.gantiSemuaJadwalUser(member, [{ nama_rutinitas: 'Lari', jam_wib: '06:00', hari_pola: 'setiap_hari' }]);
  store.aktivasiTeamHore(store.buatUndanganTeamHore(member).kode_undangan, sup, 'Siti');
  const { scheduler, terkirim } = buatSchedulerUji(store, llmPencatat('Yuk lari'));

  let pengingat = 0;
  let kabar = 0;
  for (let h = 1; h <= 30; h++) {
    pengingat += await scheduler.jalankanCekPengingat(nanti(h, '06:00'));
    kabar += await scheduler.jalankanCekKendorTeamHore(nanti(h, '20:30'));
  }
  assert.equal(pengingat, 8); // 7 hari pengingat + 1 pamit istirahat
  assert.match(terkirim.filter((t) => t.jid === member).at(-1).pesan, /istirahatkan dulu/);
  assert.equal(kabar, 2);

  // Begitu member muncul, pengingat jalan lagi dan hitungan kabar ke Team Hore dimulai ulang
  store.updateUser(member, { terakhir_interaksi: tanggalISO(nanti(30, '12:00')) });
  assert.equal(await scheduler.jalankanCekPengingat(nanti(31, '06:00')), 1);
  assert.equal(await scheduler.jalankanCekKendorTeamHore(nanti(34, '20:30')), 1);
  store.close();
});

test('scheduler: undangan yang belum dipakai diingatkan sekali saja, dan tidak kalau sudah punya Team Hore', async () => {
  const { tanggalISO } = require('../src/waktu');
  const store = buatDb(':memory:');
  const [sendiri, punya, sup] = ['628933', '628934', '628935'].map((n) => `${n}@s.whatsapp.net`);
  const hariIni = new Date();
  const plan = { ringkasan_plan: 'x', disetujui_pada: tanggalISO(new Date(hariIni.getTime() - 3 * SATU_HARI_MS)) };
  store.updateUser(sendiri, { nama: 'Hadi', status: 'AKTIF', plan });
  store.updateUser(punya, { nama: 'Rudi', status: 'AKTIF', plan });
  store.aktivasiTeamHore(store.buatUndanganTeamHore(punya).kode_undangan, sup, 'Siti');
  const { scheduler, terkirim } = buatSchedulerUji(store, llmPencatat('Mau aku buatin undangannya?\n1. Mau\n2. Nggak dulu'));
  assert.equal(await scheduler.jalankanIngatUndangan(hariIni), 1);
  assert.equal(await scheduler.jalankanIngatUndangan(hariIni), 0);
  assert.deepEqual(terkirim.map((t) => t.jid), [sendiri]);
  assert.doesNotMatch(terkirim[0].pesan, /HORE-/); // ditanya dulu, undangannya menyusul kalau dia mau
  store.close();
});

test('prompt: Team Hore ditanya dulu tanpa tanya nama, klaim produk dilarang, dan info internal Elowrie tidak bocor', () => {
  const { buatPromptOnboarding, buatPromptTeamHore, buatPromptHarian } = require('../src/prompts');
  const { TOOLS_ONBOARDING, TOOLS_HARIAN } = require('../src/tools');
  const user = { nama: 'Hadi', status: 'AKTIF', gaya_bahasa: 'santai', profil: {}, plan: {} };
  assert.match(buatPromptOnboarding(user), /TANYA DULU[\s\S]*JANGAN menanyakan nama atau hubungan/);
  for (const t of [...TOOLS_ONBOARDING, ...TOOLS_HARIAN].filter((x) => x.function.name === 'buat_undangan_team_hore')) {
    assert.deepEqual(t.function.parameters.properties, {});
  }
  for (const p of [buatPromptOnboarding(user), buatPromptTeamHore(user, []), buatPromptHarian(user, [], [], [])]) {
    assert.match(p, /Jangan menyebut minuman Elowrie rendah kalori/);
    assert.doesNotMatch(p, /margin|HPP|investor|Roscik|distributor/i);
  }
});

test('keselamatan: nyeri dada dikenali walau disebut sisi atau pemiliknya', () => {
  const { deteksiTandaBahaya } = require('../src/keselamatan');
  for (const t of ['dada kiriku nyeri banget', 'dada kiri sakit', 'dada saya tiba-tiba sakit', 'dada sebelah kiri terasa berat', 'dadaku nyeri']) {
    assert.equal(deteksiTandaBahaya(t)[0]?.kode, 'NYERI_DADA', t);
  }
  for (const t of ['push up biar dada kencang', 'makan dada ayam, kepala nyeri dikit']) assert.deepEqual(deteksiTandaBahaya(t), [], t);
});

test('tools: hari pengingat pertama dihitung kode, termasuk kalau jam hari ini sudah lewat', () => {
  const { catatanPengingatPertama } = require('../src/tools');
  const rabuSiang = new Date('2026-12-23T12:00:00+07:00');
  const jadwal = { hari_pola: 'senin,rabu,jumat', jam_wib: '06:00' };
  assert.match(catatanPengingatPertama([{ ...jadwal, terakhir_terkirim: '2026-12-23' }], 'WIB', rabuSiang), /Jumat.*25.*06:00 \(lusa\)/);
  assert.match(catatanPengingatPertama([{ ...jadwal, jam_wib: '19:00' }], 'WIB', rabuSiang), /19:00 \(hari ini\)/);
  assert.equal(catatanPengingatPertama([], 'WIB', rabuSiang), '');
});

test('agent: teks yang ditulis AI bersamaan dengan tool diberi tahu belum terkirim, supaya sapaannya tidak hilang', async () => {
  const store = buatDb(':memory:');
  const jid = '628940@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Hadi', status: 'AKTIF' });
  let pesanTool = null;
  const llm = {
    async panggilChat({ messages }) {
      pesanTool = messages.find((m) => m.role === 'tool');
      if (pesanTool) return { choices: [{ message: { role: 'assistant', content: 'Mantap, larinya jadi! Udah aku catat ya.' } }] };
      const tool_calls = [{ id: 'tc', type: 'function', function: { name: 'catat_log_harian', arguments: JSON.stringify({ kategori: 'olahraga', ringkasan: 'Lari 20 menit' }) } }];
      return { choices: [{ message: { role: 'assistant', content: 'Mantap! Aku catat dulu ya.', tool_calls } }] };
    },
  };
  await buatAgent({ store, llm }).prosesPesan({ jid, teks: 'tadi lari 20 menit' });
  assert.match(pesanTool.content, /BELUM terkirim ke user/);
  store.close();
});

// ========== GAYA CHAT SINGKAT, PROMO MANUAL, INISIATIF, DAN VIDEO NOTE ==========

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const config = require('../src/config');
const { MAKS_KARAKTER_PARAGRAF, pendekkanParagraf, terjemahkanPilihan } = require('../src/format');

// Isi sementara file promo/video untuk satu tes, lalu kembalikan seperti semula
async function denganFile(kunci, isi, jalankan) {
  const semula = config[kunci];
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'esti-'));
  config[kunci] = path.join(folder, 'berkas');
  if (isi !== null) fs.writeFileSync(config[kunci], isi);
  try {
    return await jalankan(config[kunci]);
  } finally {
    config[kunci] = semula;
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

const paragrafKepanjangan = (teks) =>
  teks.split(/\n\s*\n/).flatMap((p) => (p.includes('https://') ? p.split('\n').filter((b) => !b.includes('https://')) : [p])).filter((p) => p.length > MAKS_KARAKTER_PARAGRAF + 5);

test('format: paragraf panjang dipecah di batas kalimat, emoji ikut kalimatnya, daftar dan singkatan tidak rusak', () => {
  const panjang = 'Mantap, Bang Hadi! 🎉 Lari 20 menit pagi tadi udah kecatat, modal bagus buat target 5K. Kata dr. Budi istirahat juga penting. Besok jalan santai 10 menit aja ya 💪';
  const hasil = pendekkanParagraf(panjang).split('\n\n');
  assert.ok(hasil.length >= 2);
  assert.ok(hasil.every((p) => p.length <= MAKS_KARAKTER_PARAGRAF));
  assert.match(hasil[0], /^Mantap, Bang Hadi! 🎉/);
  assert.equal(hasil.join(' '), panjang); // tidak ada kata yang hilang
  assert.ok(!hasil.some((p) => p.endsWith('dr.')));
  assert.doesNotMatch(pendekkanParagraf('Posternya kebaca jelas nih, isinya diskon s.d. 30% semua kelas yoga dan pilates di studio partner, min. transaksi Rp200rb. Mau aku pasang?'), /(?:s\.d|min)\.\n/);
  assert.deepEqual(
    pendekkanParagraf('Pengingat pertama datang hari ini, *Rabu 23 Des jam 16:00*, jadi bentar lagi 😄 Targetnya tetap 3x seminggu ya, kalau ada yang bolong santai aja.').split('\n\n').length,
    2,
  );

  const daftar = `Ini usulanku ya, aku bikin seringan mungkin biar gampang dijalanin:\n- Jalan cepat 15 menit keliling komplek\n- 3x seminggu\n- Capek? 5 menit aja`;
  assert.equal(pendekkanParagraf(daftar), daftar);
  // Pilihan bernomor selalu menempel ke pertanyaannya
  assert.deepEqual(pecahBubble('Siap!\n\nMau aku bikinin?\n\n1. Mau\n2. Nanti dulu'), ['Siap!', 'Mau aku bikinin?\n1. Mau\n2. Nanti dulu']);
});

test('format: balasan angka diterjemahkan ke pilihannya, angka biasa tidak diutak-atik', () => {
  const tanya = 'Cocok nggak?\n1. Cocok\n2. Ringanin lagi\n3. Jelasin dulu';
  for (const [masuk, keluar] of [['1', '1. Cocok'], ['2.', '2. Ringanin lagi'], ['3️⃣', '3. Jelasin dulu'], ['no 2 aja', '2. Ringanin lagi'], ['4', '4'], ['130/90', '130/90'], ['2 gelas', '2 gelas']]) {
    assert.equal(terjemahkanPilihan(masuk, [tanya]), keluar, masuk);
  }
  assert.equal(terjemahkanPilihan('1', ['🎁 Lagi ada promo', tanya]), '1. Cocok'); // info promo menyela setelah pertanyaan
  assert.equal(terjemahkanPilihan('1', []), '1');
});

test('agent: "1" sampai ke AI sebagai pilihannya, dan undangan baru terkirim setelah user mau', async () => {
  const store = buatDb(':memory:');
  const jid = '628950@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Hadi', status: 'AKTIF' });
  store.tambahHistory(jid, 'user', 'oke setuju');
  store.tambahHistory(jid, 'assistant', 'Mau ajak orang terdekat jadi Team Hore?\n1. Mau\n2. Nanti dulu');
  const pesan = [];
  // AI lupa memanggil tool di percobaan pertama: harus ditegur, bukan dibiarkan menjanjikan undangan kosong
  const berurutan = llmBerurutan(['Sip! Undangannya di bawah ini, terusin ya 👇', { tool: 'buat_undangan_team_hore', args: {} }, 'Sip! Terusin pesan di bawah ke 2 orang ya 👇']);
  const llm = { panggilChat: (arg) => { pesan.push(arg.messages.map((m) => m.content)); return berurutan.panggilChat(arg); } };
  const balasan = await buatAgent({ store, llm }).prosesPesan({ jid, teks: '1' });
  assert.equal(pesan[0].at(-1), '1. Mau');
  assert.equal(balasan.length, 2);
  assert.match(balasan[1], /HORE-HADI-/);
  store.close();
});

test('teks bawaan: semua paragraf muat 3 baris HP dan setiap balasan maksimal 2 bubble', async () => {
  const { buatTemplateUndanganTeamHore } = require('../src/tools');
  const { buatTeksInfoKomunitas, buatTeksMemberResmi, buatAjakanSimpanNomor } = require('../src/komunitas');
  const { buatTeksPromoPenutup } = require('../src/promo');
  const { buatSambutanPertama } = require('../src/agent');
  const store = buatDb(':memory:');
  const [member, sup, lain] = ['628951', '628952', '628953'].map((n) => `${n}@s.whatsapp.net`);
  store.updateUser(member, { nama: 'Hadi', status: 'AKTIF' });
  store.updateUser(lain, { nama: 'Rudi', status: 'AKTIF' });
  const kode = store.buatUndanganTeamHore(member).kode_undangan;
  const agent = buatAgent({ store, llm: llmTakBolehDipanggil() });
  const balasan = [buatSambutanPertama({ profil: { nama_wa: 'Bagaskara' } }), buatSambutanPertama({ profil: {} })];
  for (const [jid, teks] of [[sup, kode], [sup, kode], [lain, kode], [sup, 'mulai'], [member, 'hapus data'], [member, 'stop promo']]) balasan.push(await agent.prosesPesan({ jid, teks }));
  for (const b of balasan) assert.ok(b.length <= 2, b.join(' | '));
  const lepas = [buatTemplateUndanganTeamHore('Bagaskara', 'HORE-X-1'), buatTeksInfoKomunitas(), buatTeksMemberResmi(), buatAjakanSimpanNomor().teks, buatTeksPromoPenutup('Diskon 20% di gym partner', { perluJagaGula: true })];
  for (const t of [...balasan.flat(), ...lepas]) assert.deepEqual(paragrafKepanjangan(t), [], t);
  store.close();
});

test('tools: rencana tanpa jadwal ditolak supaya pengingat yang dijanjikan benar-benar ada, kecuali user menolak diingatkan', async () => {
  const { buatEksekutorTools } = require('../src/tools');
  const store = buatDb(':memory:');
  const jid = '628964@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Budi', profil: { jenis_kelamin: 'L', kondisi_fisik_dan_cedera: 'sehat' } });
  const tools = buatEksekutorTools(store);
  const args = { ringkasan_plan: 'Jalan cepat 15 menit jam 6 pagi' };
  for (const a of [args, { ...args, daftar_jadwal: [] }]) {
    const hasil = await tools.simpan_plan_user(a, { jid });
    assert.equal(hasil.ok, false);
    assert.match(hasil.error, /JADWAL_KOSONG/);
  }
  assert.equal(store.getUser(jid).status, 'ONBOARDING');
  const tanpa = await tools.simpan_plan_user({ ...args, daftar_jadwal: [], tanpa_pengingat: true }, { jid });
  assert.equal(tanpa.ok, true);
  assert.match(tanpa.catatan, /jangan menjanjikan akan mengingatkan/);
  store.close();
});

test('llm: emoji yang terpotong setengah dibuang supaya permintaannya tidak ditolak gateway', async () => {
  const { buatClientAi } = require('../src/llm');
  let isi = null;
  const client = { chat: { completions: { create: async (p) => { isi = p.messages; return jawab('ok'); } } } };
  await buatClientAi({ modelCheap: 'x' }, { client }).panggilChat({ messages: [{ role: 'system', content: `Mantap 💪${'😊'.slice(0, 1)}...` }, { role: 'user', content: 'halo 👋' }] });
  assert.equal(isi[0].content, 'Mantap 💪...');
  assert.equal(isi[1].content, 'halo 👋');
});

test('harian: pengingat berikutnya dihitung kode, dan pilihan "Ringanin" harus benar-benar mengubah rencana', async () => {
  const { pengingatBerikutnya } = require('../src/waktu');
  const { buatPromptHarian } = require('../src/prompts');
  const jadwal = [{ id: 1, hari_pola: 'senin,rabu,jumat', jam_wib: '06:00', nama_rutinitas: 'Jalan', terakhir_terkirim: '2026-12-23' }];
  assert.equal(pengingatBerikutnya(jadwal, 'WIB', new Date('2026-12-23T12:00:00+07:00')), 'Jumat, 25 Des jam 06:00 (lusa)');
  assert.match(buatPromptHarian({ nama: 'Budi', status: 'AKTIF', profil: {}, plan: {} }, jadwal, [], []), /PENGINGAT BERIKUTNYA: \S+, \d+ \S+ jam 06:00/);

  const store = buatDb(':memory:');
  const jid = '628965@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Budi', status: 'AKTIF', plan: { ringkasan_plan: 'Jalan 15 menit' } });
  store.tambahHistory(jid, 'assistant', 'Minggu depan rencananya mau gimana?\n1. Tetap\n2. Ringanin\n3. Naikin');
  const llm = llmBerurutan(['Oke, jadi 5 menit aja ya!', { tool: 'perbarui_plan', args: { ringkasan_plan: 'Jalan 5 menit' } }, 'Beres, sekarang jalan 5 menit aja ya!']);
  await buatAgent({ store, llm }).prosesPesan({ jid, teks: '2' });
  assert.equal(store.getUser(jid).plan.ringkasan_plan, 'Jalan 5 menit');
  store.close();
});

test('promo: dibaca dari file, komentar diabaikan, dan mati sendiri setelah tanggalnya', async () => {
  const { bacaPromo } = require('../src/promo');
  const { infoKomunitas, buatTeksInfoKomunitas } = require('../src/komunitas');
  await denganFile('filePromo', null, () => {
    assert.equal(bacaPromo(), null);
    assert.match(infoKomunitas(), /TIDAK ADA promo/);
    assert.doesNotMatch(buatTeksInfoKomunitas(), /promo|penawaran|voucher|bonus/i);
  });
  await denganFile('filePromo', '# contoh\n\n', () => assert.equal(bacaPromo(), null));
  await denganFile('filePromo', '\uFEFF# minggu ini\r\nsampai: 2026-12-27\r\nDiskon 20% di gym partner\r\n', () => {
    assert.equal(bacaPromo('2026-12-27'), 'Diskon 20% di gym partner');
    assert.equal(bacaPromo('2026-12-28'), null);
  });
  await denganFile('filePromo', 'sampai: 27 Desember\nDiskon', () => assert.equal(bacaPromo(), null)); // salah tulis: diam, bukan promo basi
  await denganFile('filePromo', 'Diskon 20% di gym partner', () => assert.match(infoKomunitas(), /Promo yang sedang aktif: "Diskon 20%/));
});

test('scheduler: info promo dikirim 10 menit setelah obrolan selesai, sekali sehari, dan tidak saat user susah atau menolak', async () => {
  await denganFile('filePromo', 'Diskon 20% di gym partner', async (file) => {
    const store = buatDb(':memory:');
    const { scheduler, terkirim } = buatSchedulerUji(store, llmTakBolehDipanggil());
    const siang = new Date('2026-12-23T13:00:00+07:00');
    const nanti = (menit) => new Date(siang.getTime() + menit * 60000);
    const chat = (jid, isi, waktu = siang) => {
      store.tambahHistory(jid, 'user', isi);
      store.db.prepare('UPDATE chat_history SET dibuat_pada = ? WHERE id = (SELECT MAX(id) FROM chat_history)').run(waktu.toISOString());
    };
    const [biasa, sakit, nolak, baru, rehat] = ['628954', '628955', '628956', '628957', '628958'].map((n) => `${n}@s.whatsapp.net`);
    for (const jid of [biasa, sakit, nolak, rehat]) store.updateUser(jid, { nama: 'Uji', status: 'AKTIF' });
    store.pastikanUser(baru, null);
    store.jedaPendampingan(rehat, '2026-12-30', '2026-12-20');
    chat(biasa, 'udah jalan 15 menit tadi');
    chat(sakit, 'lagi demam nih dari semalam');
    chat(nolak, 'oke');
    chat(baru, 'halo');
    chat(rehat, 'oke');
    await buatAgent({ store, llm: llmTakBolehDipanggil() }).prosesPesan({ jid: nolak, teks: 'stop promo dong' });
    store.db.prepare('UPDATE chat_history SET dibuat_pada = ? WHERE jid = ?').run(siang.toISOString(), nolak);

    assert.equal(await scheduler.jalankanPromoPenutup(nanti(5)), 0); // obrolannya mungkin belum selesai
    assert.equal(await scheduler.jalankanPromoPenutup(nanti(11)), 1);
    assert.deepEqual(terkirim.map((t) => t.jid), [biasa]);
    assert.match(terkirim[0].pesan, /Diskon 20% di gym partner[\s\S]*status WA[\s\S]*stop promo/);
    chat(biasa, 'makasih ya', nanti(60));
    assert.equal(await scheduler.jalankanPromoPenutup(nanti(75)), 0); // sekali sehari
    chat(biasa, 'pagi', nanti(20 * 60));
    assert.equal(await scheduler.jalankanPromoPenutup(nanti(20 * 60 + 12)), 1);
    chat(biasa, 'siang', nanti(48 * 60));
    fs.writeFileSync(file, '');
    assert.equal(await scheduler.jalankanPromoPenutup(nanti(48 * 60 + 12)), 0); // file dikosongkan: langsung berhenti
    store.close();
  });
});

test('scheduler: Vita mengajak ngobrol duluan sekali sehari, tidak mengulang sebelum dibalas, dan menghormati batasnya', async () => {
  const buat = (fields = {}) => {
    const store = buatDb(':memory:');
    const jid = '628959@s.whatsapp.net';
    store.updateUser(jid, { nama: 'Hadi', status: 'AKTIF', terakhir_interaksi: '2026-12-22', plan: { ringkasan_plan: 'Jalan', disetujui_pada: '2026-12-20' }, ...fields });
    store.db.prepare('UPDATE users SET dibuat_pada = ?').run('2026-12-20T00:00:00.000Z');
    const llm = llmPencatat('Semalam tidurnya nyenyak nggak? 😴\n1. Nyenyak\n2. Kurang');
    return { store, jid, llm, ...buatSchedulerUji(store, llm) };
  };
  const chat = (store, jid, waktu) => {
    store.tambahHistory(jid, 'user', 'oke');
    store.db.prepare('UPDATE chat_history SET dibuat_pada = ? WHERE id = (SELECT MAX(id) FROM chat_history)').run(waktu);
    store.sentuhInteraksi(jid, waktu.slice(0, 10));
  };
  // Jalankan sehari penuh tiap 10 menit, kembalikan jam lokal setiap sapaan
  const sehari = async (u, tgl) => {
    const jam = [];
    for (let m = 0; m < 24 * 60; m += 10) {
      const waktu = new Date(new Date(`${tgl}T00:00:00+07:00`).getTime() + m * 60000);
      if (await u.scheduler.jalankanInisiatif(waktu)) {
        jam.push(m / 60);
        u.store.db.prepare("UPDATE chat_history SET dibuat_pada = ? WHERE id = (SELECT MAX(id) FROM chat_history) AND role = 'assistant'").run(waktu.toISOString());
      }
    }
    return jam;
  };

  const u = buat();
  const jam = await sehari(u, '2026-12-23');
  assert.equal(jam.length, 1);
  assert.ok(jam[0] >= 10 && jam[0] <= 19);
  assert.equal((await sehari(u, '2026-12-24')).length, 0); // belum dibalas
  chat(u.store, u.jid, '2026-12-24T13:30:00.000Z');
  assert.equal((await sehari(u, '2026-12-25')).length, 1);
  assert.match(u.llm.panggilan[0].messages[0].content, /BUKAN pengingat/);

  assert.equal((await sehari(buat({ plan: { ringkasan_plan: 'Jalan', disetujui_pada: '2026-12-23' } }), '2026-12-23')).length, 0); // baru mulai hari ini
  assert.equal((await sehari(buat({ jeda_mulai: '2026-12-22', jeda_sampai: '2026-12-30' }), '2026-12-23')).length, 0);
  assert.equal((await sehari(buat({ profil: { _tanpa_inisiatif: true } }), '2026-12-23')).length, 0);
  const izin = buat();
  izin.store.catatLogHarian(izin.jid, { tanggal: '2026-12-23', kategori: 'izin', ringkasan: 'sakit' });
  assert.equal((await sehari(izin, '2026-12-23')).length, 0);
  const semula = config.chat.jamInisiatif;
  config.chat.jamInisiatif = null;
  assert.equal((await sehari(buat(), '2026-12-23')).length, 0);
  config.chat.jamInisiatif = semula;
});

test('tools: user bisa menolak dichat duluan atau info promo tanpa mematikan pengingat', async () => {
  const { TOOLS_HARIAN, buatEksekutorTools } = require('../src/tools');
  const store = buatDb(':memory:');
  const jid = '628960@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Hadi', status: 'AKTIF' });
  assert.ok(TOOLS_HARIAN.some((t) => t.function.name === 'atur_pesan_otomatis'));
  const tools = buatEksekutorTools(store);
  assert.equal((await tools.atur_pesan_otomatis({}, { jid })).ok, false);
  await tools.atur_pesan_otomatis({ ngobrol_duluan: false }, { jid });
  assert.equal(store.getUser(jid).profil._tanpa_inisiatif, true);
  assert.equal(store.getUser(jid).profil._tanpa_promo, undefined);
  await tools.atur_pesan_otomatis({ ngobrol_duluan: true }, { jid });
  assert.equal(store.getUser(jid).profil._tanpa_inisiatif, false);
  store.close();
});

test('video note: dikirim sekali setelah perkenalan kalau filenya ada, kartu kontak menyusul di giliran berikutnya', async () => {
  const jalan = async (jid) => {
    const store = buatDb(':memory:');
    const agent = buatAgent({ store, llm: llmPencatat('Siap! Lagi pengen benahi apa?') });
    const hasil = [];
    for (const teks of ['halo', 'Bang Hadi', 'pengen lari 5K', 'kerja depan laptop']) hasil.push(await agent.prosesPesan({ jid, teks }));
    store.close();
    assert.ok(hasil.every((b) => b.length <= 2));
    return hasil.map((b) => b.map((p) => (typeof p === 'string' ? 'teks' : Object.keys(p)[0])).join('+'));
  };
  await denganFile('videoSambutan', 'video', async () => assert.deepEqual(await jalan('628961@s.whatsapp.net'), ['teks+teks', 'videoNote+teks', 'kontak+teks', 'teks']));
  await denganFile('videoSambutan', null, async () => assert.deepEqual(await jalan('628962@s.whatsapp.net'), ['teks+teks', 'kontak+teks', 'teks', 'teks']));
});

test('video note: library mengirimnya sebagai video note (ptv), dan kegagalannya tidak menahan balasan teks', async () => {
  const { buatKoneksiWa, susunKontenWa } = require('../src/wa');
  const { generateWAMessageContent } = require('@whiskeysockets/baileys');
  await denganFile('videoSambutan', 'bukan video sungguhan', async (file) => {
    const isi = await generateWAMessageContent(susunKontenWa({ videoNote: file }), { upload: async () => ({ mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/x' }) });
    assert.ok(isi.ptvMessage);
    assert.equal(isi.ptvMessage.mimetype, 'video/mp4');
  });

  const terkirim = [];
  const wa = buatKoneksiWa({ mediaHandler: {}, onPesanSiap: async () => [{ videoNote: '/tidak/ada.mp4' }, 'Halo, salam kenal!'] });
  wa._uji.pasangSocket({
    sendMessage: async (jid, konten) => {
      if (konten.ptv) throw new Error('gagal unggah');
      terkirim.push(konten.text);
    },
    sendPresenceUpdate: async () => {},
    readMessages: async () => {},
  });
  const semula = config.chat.jedaBalasMs;
  config.chat.jedaBalasMs = 0;
  await wa._uji.tanganiPesanMasuk({ key: { remoteJid: '628963@s.whatsapp.net', id: 'x' }, message: { conversation: 'halo' } });
  await tunggu(1200);
  config.chat.jedaBalasMs = semula;
  assert.deepEqual(terkirim, ['Halo, salam kenal!']);
});

// ========== ADMIN LEWAT CHAT ==========

async function sebagaiAdmin(nomor, jalankan) {
  const semula = config.adminJids;
  config.adminJids = nomor;
  try {
    return await jalankan();
  } finally {
    config.adminJids = semula;
  }
}

test('admin: nomor dikenali walau penulisannya beda, dan tidak tertukar dengan nomor lain', () => {
  const { adalahAdmin } = require('../src/admin');
  const jid = '6281234567890@s.whatsapp.net';
  for (const tulis of ['6281234567890', '0812-3456-7890', '+62 812 3456 7890', jid]) assert.equal(adalahAdmin(jid, [tulis]), true, tulis);
  for (const tulis of ['628123456789', '62812345678901', 'abc', '6281234567890@lid']) assert.equal(adalahAdmin(jid, [tulis]), false, tulis);
  assert.equal(adalahAdmin('6281234567890@lid', ['6281234567890']), false); // LID bukan nomor HP
  assert.equal(adalahAdmin(jid, []), false);
});

test('admin: ngobrol biasa untuk pasang, ubah tanggal, dan mematikan promo, tanpa masuk alur kenalan', async () => {
  const { bacaDetailPromo, bacaPromo } = require('../src/promo');
  const { geserTanggal, tanggalHariIniISO } = require('../src/waktu');
  const hariIni = tanggalHariIniISO();
  const [minggu, nanti] = [geserTanggal(hariIni, 4), geserTanggal(hariIni, 10)];
  const jid = '628970@s.whatsapp.net';
  await denganFile('filePromo', '# catatan tim\n', (file) =>
    sebagaiAdmin(['0897-0'], async () => {
      const store = buatDb(':memory:');
      const kirim = async (teks, naskah, pesan = []) => {
        const llm = llmBerurutan(naskah);
        const rekam = { panggilChat: (arg) => { pesan.push(arg); return llm.panggilChat(arg); } };
        return buatAgent({ store, llm: rekam, ekstraktor: { jalankan: async () => assert.fail('profil admin tidak diekstrak') } }).prosesPesan({ jid, teks, namaPengirim: 'Rara' });
      };

      // AI mengaku sudah memasang tanpa memanggil tool: ditegur, lalu benar-benar dipasang
      const panggilan = [];
      const pasang = await kirim('eh pasangin promo dong, diskon 20% di gym partner sampe minggu', ['Siap, udah aku pasang ya!', { tool: 'atur_promo', args: { isi: '*diskon 20% di gym partner.*', sampai: minggu } }, 'Beres! Nanti user dapetnya kayak gini 👇\n\n🎉 Kabar baik, lagi ada *diskon 20% di gym partner*'], panggilan);
      assert.equal(store.getUser(jid).status, 'ADMIN');
      assert.match(panggilan[0].messages[0].content, /ORANG INI ADMIN[\s\S]*PROMO DI CATATANMU: tidak ada/);
      assert.deepEqual(bacaDetailPromo(hariIni), { teks: 'diskon 20% di gym partner', mulai: null, sampai: minggu, keadaan: 'AKTIF' });
      assert.match(fs.readFileSync(file, 'utf8'), /^# catatan tim\n/); // catatan di file tidak hilang
      assert.deepEqual([pasang.length, pasang[0]], [2, 'Beres! Nanti user dapetnya kayak gini 👇']); // contoh yang ditulis ulang AI dibuang
      assert.match(pasang[1], /lagi ada \*diskon 20% di gym partner\*/); // contoh persis yang diterima user

      const perpanjang = await kirim('perpanjang seminggu lagi deh', [{ tool: 'atur_promo', args: { sampai: nanti } }, 'Oke, aku perpanjang ya!']);
      assert.equal(perpanjang.length, 1);
      assert.equal(bacaDetailPromo(hariIni).sampai, nanti);
      assert.equal(bacaPromo(geserTanggal(nanti, 1)), null);

      // Koneksi AI putus setelah promonya telanjur berubah: tetap dikonfirmasi, bukan disuruh kirim ulang
      let ke = 0;
      const putus = { panggilChat: async () => { if (ke++) throw new Error('Connection error.'); return llmBerurutan([{ tool: 'atur_promo', args: { tanpa_batas: true } }]).panggilChat({ messages: [] }); } };
      const cadangan = await buatAgent({ store, llm: putus }).prosesPesan({ jid, teks: 'hapus tanggal selesainya' });
      assert.match(cadangan.join(' '), /udah kepasang, jalan terus/);
      assert.equal(bacaDetailPromo(hariIni).sampai, null);

      await kirim('stop promo', [{ tool: 'matikan_promo', args: {} }, 'Siap, udah aku matiin.']); // untuk semua orang, bukan cuma dirinya
      assert.equal(bacaPromo(), null);
      assert.equal(store.getUser(jid).profil._tanpa_promo, undefined);
      store.close();
    }),
  );
});

test('admin: promo dicek dulu (link, terlalu panjang, tanggal lewat), bisa dijadwalkan, dan orang lain ditolak', async () => {
  const { buatEksekutorTools } = require('../src/tools');
  const { bacaPromo, bacaDetailPromo } = require('../src/promo');
  const { geserTanggal, tanggalHariIniISO } = require('../src/waktu');
  const hariIni = tanggalHariIniISO();
  const store = buatDb(':memory:');
  const [admin, biasa] = ['628971@s.whatsapp.net', '628972@s.whatsapp.net'];
  for (const jid of [admin, biasa]) store.updateUser(jid, { nama: 'Uji', status: 'AKTIF' });
  const tools = buatEksekutorTools(store);
  const ctx = (jid) => ({ jid, pesanTambahan: [], pesanSebelum: [] });
  await denganFile('filePromo', null, () =>
    sebagaiAdmin(['628971'], async () => {
      assert.match((await tools.atur_promo({ isi: 'diskon' }, ctx(biasa))).error, /BUKAN_ADMIN/);
      for (const [args, galat] of [
        [{}, /ISI_KOSONG/],
        [{ isi: 'cek https://contoh.com' }, /ADA_LINK/],
        [{ isi: 'x'.repeat(81) }, /KEPANJANGAN/],
        [{ isi: 'diskon 10%', sampai: '27 Desember' }, /TANGGAL_SALAH/],
        [{ isi: 'diskon 10%', sampai: geserTanggal(hariIni, -1) }, /TANGGAL_LEWAT/],
      ]) assert.match((await tools.atur_promo(args, ctx(admin))).error, galat);
      assert.equal(bacaDetailPromo(), null);

      const mulai = geserTanggal(hariIni, 2);
      assert.equal((await tools.atur_promo({ isi: 'diskon 10%', mulai, sampai: geserTanggal(hariIni, 3) }, ctx(admin))).ok, true);
      assert.equal(bacaDetailPromo(hariIni).keadaan, 'TERJADWAL');
      assert.equal(bacaPromo(hariIni), null);
      assert.equal(bacaPromo(mulai), 'diskon 10%');

      // Ralat isi tidak boleh diam-diam membuang jadwalnya, dan poster tanpa pesan ditanya dulu
      const ralat = await tools.atur_promo({ isi: 'diskon 15%' }, ctx(admin));
      assert.match(ralat.error, new RegExp(`TANGGAL_LAMA.*mulai: ${mulai}, sampai: `));
      assert.match((await tools.atur_promo({ isi: 'diskon 15%', promo_lain: true }, { ...ctx(admin), fotoTanpaPesan: true })).error, /TANYA_DULU/);
      assert.equal(bacaDetailPromo(hariIni).teks, 'diskon 10%');
      const lain = await tools.atur_promo({ isi: 'diskon 15%', promo_lain: true }, ctx(admin));
      assert.match(lain.sampai, /belum ada tanggal selesai/);

      assert.match((await tools.matikan_promo({}, ctx(biasa))).error, /BUKAN_ADMIN/);
      assert.equal(bacaPromo(hariIni), 'diskon 15%');
    }),
  );
  store.close();
});

test('admin: tools promo hanya untuk admin, admin yang jadi peserta tetap didampingi, dan statusnya ikut ADMIN_JIDS', async () => {
  const store = buatDb(':memory:');
  const [peserta, baru] = ['628973@s.whatsapp.net', '628974@s.whatsapp.net'];
  store.updateUser(peserta, { nama: 'Hadi', status: 'AKTIF' });
  const namaTools = async (jid, teks = 'hai apa kabar hari ini') => {
    let arg = null;
    await buatAgent({ store, llm: { panggilChat: async (a) => { arg = { ...a, messages: [...a.messages] }; return jawab('Baik! 😊'); } } }).prosesPesan({ jid, teks });
    return { tools: arg.tools.map((t) => t.function.name), sistem: arg.messages[0].content };
  };
  await denganFile('filePromo', null, async () => {
    const tanpa = await namaTools(peserta);
    assert.ok(!tanpa.tools.includes('atur_promo'));
    assert.doesNotMatch(tanpa.sistem, /ORANG INI ADMIN/);
    await sebagaiAdmin(['628973', '628974'], async () => {
      const harian = await namaTools(peserta);
      assert.ok(harian.tools.includes('atur_promo') && harian.tools.includes('catat_log_harian'));
      assert.equal(store.getUser(peserta).status, 'AKTIF');
      const admin = await namaTools(baru, 'halo');
      assert.deepEqual(admin.tools, ['mulai_program_sendiri', 'atur_promo', 'matikan_promo']);
      assert.match(admin.sistem, /BUKAN peserta/);

      // Admin mau mencoba programnya: masuk kenalan dan tidak dikembalikan ke mode admin
      await buatAgent({ store, llm: llmBerurutan([{ tool: 'mulai_program_sendiri', args: {} }, 'Asik! Mau benahi apa dulu?']) }).prosesPesan({ jid: baru, teks: 'aku mau coba programnya' });
      assert.equal(store.getUser(baru).status, 'ONBOARDING');
      assert.ok((await namaTools(baru, 'pengen kurus')).tools.includes('atur_promo'));
      assert.equal(store.getUser(baru).status, 'ONBOARDING');
      store.updateUser(baru, { status: 'ADMIN' });
    });
    await namaTools(baru); // nomornya sudah dicopot
    assert.equal(store.getUser(baru).status, 'ONBOARDING');
  });
  store.db.prepare("UPDATE users SET profil_json = json_set(profil_json, '$._promo_terakhir', '2026-12-23') WHERE jid = ?").run(peserta);
  assert.equal(store.hitungPromoTerkirim('2026-12-23'), 1);
  store.close();
});

test('kontak: member lama ikut disimpan otomatis, dan yang belum berhasil dicoba lagi di obrolan berikutnya', async (t) => {
  t.mock.method(console, 'log', () => {}); // keluaran stdout bisa merusak jalur laporan node --test
  const { buatKoneksiWa } = require('../src/wa');
  const store = buatDb(':memory:');
  const jid = '628975@s.whatsapp.net';
  store.updateUser(jid, { nama: 'Hadi', status: 'AKTIF' }); // belum pernah dapat kartu kontak
  const wa = buatKoneksiWa({ mediaHandler: {}, onPesanSiap: async () => [] });
  const disimpan = [];
  const agent = buatAgent({ store, llm: llmPencatat('Siap! 😊'), simpanKontak: wa.simpanKontak });
  const chat = async () => {
    await agent.prosesPesan({ jid, teks: 'pagi' });
    await tunggu(20);
  };
  await chat(); // WA sedang terputus: jangan ditandai sudah tersimpan
  assert.equal(store.getUser(jid).profil._kontak_disimpan, undefined);
  wa._uji.pasangSocket({ addOrEditContact: async (tujuan, kontak) => disimpan.push([tujuan, kontak.fullName]) });
  await chat();
  await chat();
  assert.deepEqual(disimpan, [[jid, 'Hadi (Energi Sehat)']]);
  assert.equal(await wa.simpanKontak('123@lid', 'X'), false);
  store.close();
});
