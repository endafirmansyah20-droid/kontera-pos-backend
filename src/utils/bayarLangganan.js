const Cabang = require('../models/Cabang');
const Subscription = require('../models/Subscription');
const PembayaranLangganan = require('../models/PembayaranLangganan');
const { tambahBulan } = require('./tagihan');

const langgananPemilik = (owner, sesi = null) => Subscription.find({ owner }).populate('cabang', 'nama isActive').session(sesi).lean();

// Memperpanjang semua cabang yang ditagih dan mencatat pembayarannya. Wajib di dalam transaksi.
// Dipakai konfirmasi superadmin dan QRIS otomatis, supaya hasilnya selalu sama.
async function perpanjang({ t, bulan, jumlah, owner, langganan, oleh, cara, orderId, sesi, kini = new Date() }) {
  const mulai = t.jatuhTempo && t.jatuhTempo > kini ? t.jatuhTempo : kini;
  const sampai = tambahBulan(mulai, bulan);
  for (const c of t.ditagih) {
    await Subscription.updateOne({ _id: c.langganan }, { $set: { status: 'aktif', expiredAt: sampai, harga: c.harga, ...(c.kunci && { kunci: c.kunci }) }, $unset: { menungguBayar: 1, sebelumMati: 1 } }, { session: sesi });
  }
  await Cabang.updateMany({ _id: { $in: t.ditagih.map(c => c.cabang) } }, { $set: { isActive: true } }, { session: sesi });
  const nama = t.ditagih[0].nama + (t.ditagih.length > 1 ? ` dan ${t.ditagih.length - 1} cabang lain` : '');
  await PembayaranLangganan.create([{
    subscription: langganan, cabang: t.ditagih[0].cabang, owner: owner?._id, namaCabang: nama, namaOwner: owner?.name || '',
    rincian: t.ditagih.map(c => ({ cabang: c.cabang, nama: c.nama, harga: c.harga, bulanKurang: c.bulanKurang })),
    bulan, jumlah, berlakuSampai: sampai, oleh, cara, orderId,
  }], { session: sesi });
  return { nama, sampai, jumlah };
}

module.exports = { langgananPemilik, perpanjang };
