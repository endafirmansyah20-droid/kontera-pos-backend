const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const crypto = require('crypto');

// Berisi {"va":"...","apiKey":"...","production":true}. Sengaja di LUAR folder repo.
// Tanpa file ini QRIS tidak ditawarkan, owner tetap bisa membayar lewat transfer.
// Di mode asli, IP server dan domain kontera.id harus terdaftar di dashboard iPaymu.
const LOKASI = process.env.IPAYMU_KUNCI || path.join(os.homedir(), 'kunci-kontera', 'ipaymu.json');
const KABAR = 'https://kontera.id/api/pembayaran/ipaymu';
// iPaymu mewajibkan data pembeli. Dikirim kontak KonterA, supaya data owner tidak keluar.
const PEMBELI = { name: 'KonterA', phone: '081288132147', email: 'konterapos@gmail.com' };
const MENIT = 60000;

let peringatan = '';
const ingatkan = (teks) => { if (teks !== peringatan) { peringatan = teks; console.error('[ipaymu]', teks); } };

function kunci() {
  let k;
  try { k = JSON.parse(fs.readFileSync(LOKASI, 'utf8').replace(/^\uFEFF/, '')); }
  catch (err) { if (err.code !== 'ENOENT') ingatkan(`file kunci tidak bisa dibaca: ${err.code || 'isi tidak valid'}`); return null; }
  const va = String(k?.va || '').trim(), apiKey = String(k?.apiKey || '').trim();
  if (!va || !apiKey) { ingatkan('va atau apiKey belum diisi'); return null; }
  if (k.production === true) return { va, apiKey, alamat: 'https://my.ipaymu.com' };
  // Mode percobaan bisa "dibayar" tanpa uang sungguhan, jadi tidak boleh menyala di server toko.
  if (process.env.NODE_ENV === 'production') { ingatkan('kunci percobaan (Sandbox) tidak dipakai di server asli'); return null; }
  return { va, apiKey, alamat: process.env.IPAYMU_ALAMAT || 'https://sandbox.ipaymu.com' };
}
const siap = () => !!kunci();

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

async function ambilGambar(alamat) {
  const u = new URL(alamat);
  const tujuan = new URL(kunci().alamat);
  if (u.host !== tujuan.host && !(u.protocol === 'https:' && u.hostname.endsWith('.ipaymu.com'))) throw new Error('alamat gambar QR tidak dikenal');
  const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
  const jenis = (r.headers.get('content-type') || '').split(';')[0].trim();
  const isi = Buffer.from(await r.arrayBuffer());
  if (!r.ok || !['image/png', 'image/jpeg', 'image/svg+xml'].includes(jenis) || !isi.length || isi.length > 500000) throw new Error(`gambar QR tidak bisa diambil (${r.status} ${jenis})`);
  return `data:${jenis};base64,${isi.toString('base64')}`;
}

// Masa berlaku QRIS ditentukan iPaymu. `menit` hanya batas terlama yang ditampilkan ke owner.
async function buatQris({ orderId, jumlah, nama, menit }) {
  const d = await panggil('payment/direct', {
    ...PEMBELI, amount: jumlah, notifyUrl: KABAR, referenceId: orderId, comments: nama.slice(0, 50),
    paymentMethod: 'qris', paymentChannel: 'mpm', feeDirection: 'MERCHANT',
  });
  if (!d.TransactionId || !d.QrImage) throw new Error('jawaban iPaymu tidak berisi kode QR');
  // Yang dibayar owner harus sama dengan tagihannya, tanpa tambahan biaya.
  if (Number(d.Total) !== jumlah) throw new Error(`jumlah dari iPaymu berbeda (${d.Total})`);
  const kini = Date.now(), habis = +dariWib(d.Expired);
  return {
    trxId: String(d.TransactionId), gambar: await ambilGambar(d.QrImage),
    kedaluwarsa: new Date(habis > kini ? Math.min(habis, kini + menit * MENIT) : kini + 5 * MENIT),
  };
}

const KEADAAN = { 0: 'menunggu', 1: 'lunas', 6: 'lunas', 7: 'lunas', '-2': 'kedaluwarsa', 2: 'gagal', 3: 'gagal', 4: 'gagal', 5: 'gagal' };
// 6 = uang sudah masuk, tapi belum bisa ditarik.
async function status({ trxId, orderId }) {
  if (!trxId) return { keadaan: 'tidakada' }; // QR tidak pernah jadi, tidak mungkin dibayar
  const d = await panggil('transaction', { transactionId: trxId });
  if (String(d.TransactionId) !== trxId || (d.ReferenceId && String(d.ReferenceId) !== orderId)) throw new Error('jawaban status untuk transaksi lain');
  const keadaan = KEADAAN[d.Status];
  if (!keadaan) throw new Error(`status iPaymu tidak dikenal (${d.Status})`);
  const pada = dariWib(d.SuccessDate);
  return { keadaan, jumlah: Number(d.Amount), dibayarPada: isNaN(pada) ? new Date() : pada };
}

module.exports = { siap, buatQris, status };
