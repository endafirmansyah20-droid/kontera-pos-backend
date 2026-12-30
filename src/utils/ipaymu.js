const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const crypto = require('crypto');

// Berisi {"va":"...","apiKey":"...","production":true,"untuk":["username"]}. Sengaja di LUAR folder repo.
// `untuk`: username owner yang ditawari QRIS, atau "semua". Kosong = belum ditawarkan ke siapa pun.
// Diisi lewat `node scripts/kunci-ipaymu.js`.
// Tanpa file ini QRIS tidak ditawarkan, owner tetap bisa membayar lewat transfer.
// Di mode asli, IP server dan domain kontera.id harus terdaftar di dashboard iPaymu.
const LOKASI = process.env.IPAYMU_KUNCI || path.join(os.homedir(), 'kunci-kontera', 'ipaymu.json');
const KABAR = 'https://kontera.id/api/pembayaran/ipaymu';
// iPaymu mewajibkan data pembeli. Dikirim kontak KonterA, supaya data owner tidak keluar.
const PEMBELI = { name: 'KonterA', phone: '081288132147', email: 'konterapos@gmail.com' };
const MENIT = 60000;
const UMUR_JAM = 1; // halaman bayar, iPaymu hanya menerima hitungan jam

let peringatan = '';
const ingatkan = (teks) => { if (teks !== peringatan) { peringatan = teks; console.error('[ipaymu]', teks); } };

function kunci() {
  let k;
  try { k = JSON.parse(fs.readFileSync(LOKASI, 'utf8').replace(/^\uFEFF/, '')); }
  catch (err) { if (err.code !== 'ENOENT') ingatkan(`file kunci tidak bisa dibaca: ${err.code || 'isi tidak valid'}`); return null; }
  const va = String(k?.va || '').trim(), apiKey = String(k?.apiKey || '').trim();
  if (!va || !apiKey) { ingatkan('va atau apiKey belum diisi'); return null; }
  const { untuk } = k;
  if (k.production === true) return { va, apiKey, untuk, alamat: 'https://my.ipaymu.com' };
  // Mode percobaan bisa "dibayar" tanpa uang sungguhan, jadi tidak boleh menyala di server toko.
  if (process.env.NODE_ENV === 'production') { ingatkan('kunci percobaan (Sandbox) tidak dipakai di server asli'); return null; }
  return { va, apiKey, untuk, alamat: process.env.IPAYMU_ALAMAT || 'https://sandbox.ipaymu.com' };
}
const siap = () => !!kunci();
const siapUntuk = (owner) => {
  const untuk = kunci()?.untuk;
  return untuk === 'semua' || (Array.isArray(untuk) && untuk.includes(owner.username));
};

const jamWib = () => new Date(Date.now() + 7 * 60 * MENIT).toISOString().replace(/\D/g, '').slice(0, 14);
// Jam iPaymu selalu WIB, tanpa keterangan zona.
const dariWib = (teks) => new Date(`${String(teks || '').replace(' ', 'T')}+07:00`);

async function panggil(jalur, isi) {
  const k = kunci();
  if (!k) throw new Error('iPaymu belum disiapkan');
  const body = JSON.stringify(isi);
  const sidik = crypto.createHash('sha256').update(body).digest('hex');
  const signature = crypto.createHmac('sha256', k.apiKey).update(`POST:${k.va}:${sidik}:${k.apiKey}`).digest('hex');
  const r = await fetch(`${k.alamat}/api/v2/${jalur}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', va: k.va, signature, timestamp: jamWib() },
    body,
    signal: AbortSignal.timeout(15000),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || Number(d.Status) !== 200 || !d.Data) throw new Error(`iPaymu menolak (${d.Status || r.status}): ${String(d.Message || '').slice(0, 150)}`);
  return d.Data;
}

// Owner membayar di halaman iPaymu. QR yang tampil langsung di aplikasi (payment/direct) ditolak
// iPaymu dengan "Suspicious buyer" untuk akun yang belum diberi izin khusus.
async function buatHalaman({ orderId, jumlah, nama }) {
  const kembali = `https://kontera.id/owner/cabang/bayar?nomor=${orderId}`;
  const d = await panggil('payment', {
    product: [nama], qty: ['1'], price: [String(jumlah)], description: [nama], referenceId: orderId,
    returnUrl: kembali, cancelUrl: kembali, notifyUrl: KABAR, expired: UMUR_JAM,
    buyerName: PEMBELI.name, buyerPhone: PEMBELI.phone, buyerEmail: PEMBELI.email,
    paymentMethod: 'qris', feeDirection: 'MERCHANT',
  });
  const u = new URL(d.Url);
  if (u.host !== new URL(kunci().alamat).host && !(u.protocol === 'https:' && u.hostname.endsWith('.ipaymu.com'))) throw new Error('alamat halaman bayar tidak dikenal');
  return { halaman: u.href, kedaluwarsa: new Date(Date.now() + UMUR_JAM * 60 * MENIT) };
}

const LUNAS = [1, 6, 7]; // 6 = uang sudah masuk, tapi belum bisa ditarik
const lunas = (t) => LUNAS.includes(Number(t.Status));
const tanggalWib = (d) => new Date(+d + 7 * 60 * MENIT).toISOString().slice(0, 10);

// Nomor transaksi baru ada setelah owner memilih QRIS di halaman iPaymu, dan bisa lebih dari satu
// kalau diulang. Jadi dicari lewat nomor tagihan kita di riwayat iPaymu.
async function cariLunas(orderId, sejak) {
  for (let page = 1; page <= 25; page += 1) {
    const d = await panggil('history', { date: 'created_at', startdate: tanggalWib(sejak), enddate: tanggalWib(Date.now()), orderBy: 'id', order: 'DESC', page, limit: 20 });
    if (!Array.isArray(d.Transaction)) throw new Error('jawaban riwayat iPaymu tidak dikenal');
    const t = d.Transaction.find(x => String(x.ReferenceId) === orderId && lunas(x));
    if (t) return String(t.TransactionId);
    if (page >= Number(d.Pagination?.total_pages || 1)) return '';
  }
  throw new Error('riwayat iPaymu terlalu panjang');
}

// null = belum dibayar. `diduga` = nomor transaksi dari kabar iPaymu, tetap dicocokkan dengan tagihannya.
async function pembayaran({ orderId, createdAt }, diduga) {
  const trxId = diduga || await cariLunas(orderId, createdAt);
  if (!trxId) return null;
  const d = await panggil('transaction', { transactionId: trxId });
  if (String(d.TransactionId) !== trxId || String(d.ReferenceId) !== orderId) throw new Error('jawaban status untuk transaksi lain');
  if (!lunas(d)) return null;
  const pada = dariWib(d.SuccessDate);
  // SubTotal = harga langganan. Amount bisa lebih besar karena biaya tambahan iPaymu ke pembeli.
  return { trxId, jumlah: Number(d.SubTotal ?? d.Amount), dibayarPada: isNaN(pada) ? new Date() : pada };
}

module.exports = { siap, siapUntuk, buatHalaman, pembayaran };
