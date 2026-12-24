const config = require('./config');

/**
 * Apakah JID ini nomor admin (ADMIN_JIDS di .env)? Penulisan nomor bebas: "0812-3456-7890", "+62 812 3456 7890", atau JID lengkap.
 */
function adalahAdmin(jid, daftar = config.adminJids) {
  return daftar.some((admin) => {
    if (admin.includes('@')) return admin === jid;
    const nomor = admin.replace(/\D/g, '').replace(/^0/, '62');
    return nomor !== '' && jid === `${nomor}@s.whatsapp.net`;
  });
}

module.exports = { adalahAdmin };
