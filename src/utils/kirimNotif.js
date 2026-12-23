const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { JWT } = require('google-auth-library');

// Kunci rahasia Firebase sengaja di LUAR folder repo supaya tidak mungkin ikut ke GitHub.
// Tanpa file ini notifikasi HP mati dan bagian lain server tetap berjalan normal.
const LOKASI_KUNCI = process.env.FIREBASE_KUNCI || path.join(os.homedir(), 'kunci-kontera', 'firebase.json');

function bacaKunci() {
  if (!fs.existsSync(LOKASI_KUNCI)) return null;
  const k = JSON.parse(fs.readFileSync(LOKASI_KUNCI, 'utf8'));
  if (!k.project_id || !k.client_email || !k.private_key) throw new Error('isi file kunci Firebase tidak lengkap');
  return k;
}

// Mengembalikan fungsi kirim(token, pesan) → 'terkirim' | 'token_mati' | 'ditolak' | 'coba_lagi'
function buatPengirim(kunci) {
  const auth = new JWT({
    email: kunci.client_email,
    key: kunci.private_key,
    scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
  });
  const url = `https://fcm.googleapis.com/v1/projects/${kunci.project_id}/messages:send`;

  return async function kirim(token, { judul, isi, data, kanal = 'stok-habis' }) {
    try {
      const { token: akses } = await auth.getAccessToken();
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${akses}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          message: {
            token,
            notification: { title: judul, body: isi },
            data,
            android: { priority: 'HIGH', ttl: '86400s', notification: { channel_id: kanal } },
          },
        }),
      });
      if (res.ok) return 'terkirim';
      const galat = (await res.json().catch(() => ({}))).error || {};
      const kode  = (galat.details || []).find(d => d.errorCode)?.errorCode;
      // HP sudah menghapus aplikasi, atau token milik proyek Firebase lain.
      if (kode === 'UNREGISTERED' || kode === 'SENDER_ID_MISMATCH') return 'token_mati';
      console.error('[notif] gagal kirim:', res.status, kode || galat.status || '');
      return res.status === 400 ? 'ditolak' : 'coba_lagi';
    } catch (err) {
      console.error('[notif] gagal kirim:', err.message);
      return 'coba_lagi';
    }
  };
}

// Satu pengirim dipakai bersama. null = server ini tidak punya kunci Firebase.
let bersama;
function ambilPengirim() {
  if (bersama === undefined) {
    const kunci = bacaKunci();
    bersama = kunci ? buatPengirim(kunci) : null;
  }
  return bersama;
}

module.exports = { LOKASI_KUNCI, bacaKunci, buatPengirim, ambilPengirim };
