const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const crypto = require('crypto');

// Berisi {"serverKey":"...","signatureKey":"...","production":true}. Sengaja di LUAR folder repo.
// Tanpa file ini QRIS tidak ditawarkan, owner tetap bisa membayar lewat transfer.
const LOKASI = process.env.MIDTRANS_KUNCI || path.join(os.homedir(), 'kunci-kontera', 'midtrans.json');
let peringatan = '';
const ingatkan = (teks) => { if (teks !== peringatan) { peringatan = teks; console.error('[midtrans]', teks); } };

function kunci() {
  let k;
  try { k = JSON.parse(fs.readFileSync(LOKASI, 'utf8').replace(/^\uFEFF/, '')); }
  catch (err) { if (err.code !== 'ENOENT') ingatkan(`file kunci tidak bisa dibaca: ${err.code || 'isi tidak valid'}`); return null; }
  if (!k.serverKey || !k.signatureKey) { ingatkan('serverKey atau signatureKey belum diisi'); return null; }
  if (k.production === true) return { ...k, alamat: 'https://api.midtrans.com' };
  // Mode percobaan bisa "dibayar" siapa saja lewat simulator, jadi tidak boleh menyala di server toko.
  if (process.env.NODE_ENV === 'production') { ingatkan('kunci percobaan (Sandbox) tidak dipakai di server asli'); return null; }
  return { ...k, alamat: process.env.MIDTRANS_ALAMAT || 'https://api.sandbox.midtrans.com' };
}
const siap = () => !!kunci();

async function panggil(jalur, isi) {
  const k = kunci();
  if (!k) throw new Error('Midtrans belum disiapkan');
  const r = await fetch(`${k.alamat}/v2/${jalur}`, {
    method: isi === undefined ? 'GET' : 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${k.serverKey}:`).toString('base64')}` },
    ...(isi && { body: JSON.stringify(isi) }),
    signal: AbortSignal.timeout(15000),
  });
  const d = await r.json();
  return { ...d, kode: Number(d.status_code) || r.status };
}

async function ambilGambar(alamat) {
  const u = new URL(alamat);
  const tujuan = new URL(kunci().alamat);
  if (u.host !== tujuan.host && !(u.protocol === 'https:' && u.hostname.endsWith('.midtrans.com'))) throw new Error('alamat gambar QR tidak dikenal');
  const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
  const jenis = (r.headers.get('content-type') || '').split(';')[0];
  const isi = Buffer.from(await r.arrayBuffer());
  if (!r.ok || !['image/png', 'image/jpeg'].includes(jenis) || !isi.length || isi.length > 500000) throw new Error('gambar QR tidak bisa diambil');
  return `data:${jenis};base64,${isi.toString('base64')}`;
}

async function buatQris({ orderId, jumlah, nama, menit }) {
  const d = await panggil('charge', {
    payment_type: 'qris',
    transaction_details: { order_id: orderId, gross_amount: jumlah },
    item_details: [{ id: 'langganan', price: jumlah, quantity: 1, name: nama.slice(0, 50) }],
    qris: { acquirer: 'gopay' },
    custom_expiry: { expiry_duration: menit, unit: 'minute' },
  });
  const gambar = d.actions?.find(a => a.name === 'generate-qr-code')?.url;
  if (d.kode !== 201 || !gambar) throw new Error(`QRIS ditolak Midtrans (${d.kode}): ${String(d.status_message || '').slice(0, 200)}`);
  // Jam Midtrans selalu WIB, tanpa keterangan zona.
  const habis = new Date(`${String(d.expiry_time || '').replace(' ', 'T')}+07:00`);
  return { gambar: await ambilGambar(gambar), kedaluwarsa: isNaN(habis) ? new Date(Date.now() + menit * 60000) : habis };
}

const status  = (orderId) => panggil(`${encodeURIComponent(orderId)}/status`);
const hentikan = (orderId) => panggil(`${encodeURIComponent(orderId)}/expire`, {});

// Sejak 28 Okt 2026 tanda tangan memakai Signature Secret Key, bukan Server Key.
function tandaTanganCocok(b) {
  const k = kunci();
  if (!k || ![b?.order_id, b?.status_code, b?.gross_amount, b?.signature_key].every(x => typeof x === 'string')) return false;
  const benar = Buffer.from(crypto.createHash('sha512').update(b.order_id + b.status_code + b.gross_amount + k.signatureKey).digest('hex'));
  const kiriman = Buffer.from(b.signature_key);
  return benar.length === kiriman.length && crypto.timingSafeEqual(benar, kiriman);
}

module.exports = { siap, buatQris, status, hentikan, tandaTanganCocok };
