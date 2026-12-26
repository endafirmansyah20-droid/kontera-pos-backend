const fs   = require('fs');
const os   = require('os');
const path = require('path');
const nodemailer = require('nodemailer');

// Berisi {"email":"...","sandi":"..."} (sandi aplikasi Google, bukan password Gmail).
// Sengaja di LUAR folder repo. Tanpa file ini reset lewat email mati, bagian lain tetap berjalan.
const LOKASI = process.env.EMAIL_KUNCI || path.join(os.homedir(), 'kunci-kontera', 'email.json');

function bacaKunci() {
  try {
    const k = JSON.parse(fs.readFileSync(LOKASI, 'utf8').replace(/^\uFEFF/, ''));
    return k.email && k.sandi ? k : null;
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('[email] file kunci tidak bisa dibaca:', err.code || 'isi tidak valid');
    return null;
  }
}

// null kalau email belum disiapkan di server.
exports.siapkanPengirim = () => {
  const k = bacaKunci();
  if (!k) return null;
  const jalur = nodemailer.createTransport({
    host: k.host || 'smtp.gmail.com', port: k.port || 465, secure: !k.host,
    auth: { user: k.email, pass: String(k.sandi).replace(/\s/g, '') },
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
  });
  return (pesan) => jalur.sendMail({ from: { name: 'KonterA', address: k.email }, ...pesan });
};
