const mongoose       = require('mongoose');
const Cabang         = require('../models/Cabang');
const Product        = require('../models/Product');
const Saldo          = require('../models/Saldo');
const TransferCabang = require('../models/TransferCabang');
const { StockLog }   = require('../models/index');
const { bacaCabang } = require('../utils/fitur');
const { ubahSaldo, dalamTransaksi } = require('../utils/saldo');
const { deductStockFIFO } = require('../utils/stokFifo');
const { buatPencocok, nilaiBatch, bagiBatch, kabariHP } = require('../utils/transferCabang');

const tolak = (status, message) => { throw Object.assign(new Error(message), { status }); };
const rp = (n) => `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
const idSah = (id) => typeof id === 'string' && mongoose.isValidObjectId(id);
const bulat = (n) => (typeof n === 'number' && Number.isSafeInteger(n) ? n : NaN);
const jalan = (kerja) => async (req, res) => {
  try { await kerja(req, res); } catch (err) {
    if (!err.status) console.error('[transfer-cabang]', err.message);
    res.status(err.status || 500).json({ success: false, message: err.status ? err.message : 'Gagal memproses transfer, coba lagi' });
  }
};

// Siapa pemakainya: owner memegang semua cabangnya, admin/karyawan hanya cabangnya sendiri.
async function kenali(req) {
  const u = req.user;
  if (u.role === 'owner') return { ownerId: u._id, owner: true, cabangId: null, izin: { transfer: true, modal: true } };
  const cabangId = u.cabang?._id;
  if (!['admin', 'karyawan'].includes(u.role) || !cabangId) tolak(403, 'Transfer antar cabang hanya untuk toko');
  const cabang = await Cabang.findById(cabangId).select('owner').lean();
  if (!cabang?.owner) tolak(403, 'Cabang ini belum terhubung ke Owner');
  const { izin } = await bacaCabang(cabangId, u.role);
  return { ownerId: cabang.owner, owner: false, cabangId: String(cabangId), izin };
}
async function kenaliPengirim(req) {
  const p = await kenali(req);
  if (!p.izin.transfer) tolak(403, 'Transfer antar cabang hanya untuk Owner. Minta Owner menyalakan izinnya.');
  return p;
}

async function duaCabang(p, dari, ke) {
  if (!idSah(dari) || !idSah(ke)) tolak(400, 'Pilih cabang asal dan tujuan');
  if (dari === ke) tolak(400, 'Cabang asal dan tujuan tidak boleh sama');
  if (!p.owner && dari !== p.cabangId) tolak(403, 'Admin hanya bisa mengirim dari cabangnya sendiri');
  const daftar = await Cabang.find({ _id: { $in: [dari, ke] }, owner: p.ownerId, isActive: true }).select('nama').lean();
  const cari = (id) => daftar.find(c => String(c._id) === id) || tolak(403, 'Cabang tidak ditemukan atau sedang nonaktif');
  return [cari(dari), cari(ke)];
}

// Modal tidak dikirim ke admin/karyawan yang tidak diizinkan melihatnya.
function tampilan(t, p) {
  const lihatModal = p.owner || p.izin.modal;
  const punyaku = p.owner || String(t.dari) === p.cabangId;
  return {
    _id: t._id, jenis: t.jenis, dari: t.dari, ke: t.ke, dariNama: t.dariNama, keNama: t.keNama,
    status: t.status, putusan: t.putusan, createdAt: t.createdAt, olehNama: t.olehNama,
    diterimaNama: t.diterimaNama, diterimaPada: t.diterimaPada, dibatalkanNama: t.dibatalkanNama,
    items: t.items.map(i => ({ _id: i._id, kode: i.kode, nama: i.nama, unit: i.unit, jumlah: i.jumlah, diterima: i.diterima })),
    nilai: t.jenis === 'saldo' || lihatModal ? t.nilai : null,
    akunDariNama: t.akunDariNama, akunKeNama: t.akunKeNama, biaya: t.biaya,
    bisaBatal: punyaku && p.izin.transfer && (t.status === 'dikirim' || (t.jenis === 'saldo' && t.status === 'selesai')),
    bisaTerima: t.status === 'dikirim' && (p.owner || String(t.ke) === p.cabangId),
    bisaPutus: p.owner && t.status === 'kurang' && !t.putusan,
  };
}

// GET /cabang : pilihan cabang di formulir
exports.cabang = jalan(async (req, res) => {
  const p = await kenaliPengirim(req);
  const data = await Cabang.find({ owner: p.ownerId, isActive: true }).select('nama').sort('nama').lean();
  res.json({ success: true, data, dariTetap: p.cabangId });
});

// GET /isi?dari=&ke= : stok dan saldo kedua cabang
exports.isi = jalan(async (req, res) => {
  const p = await kenaliPengirim(req);
  const [dari, ke] = await duaCabang(p, req.query.dari, req.query.ke);
  const [asal, tujuan, akunDari, akunKe] = await Promise.all([
    Product.find({ cabang: dari._id, type: 'fisik', isActive: true }).sort('name').lean(),
    Product.find({ cabang: ke._id }).select('code name type stock isActive').lean(),
    Saldo.find({ cabang: dari._id, isActive: true, akunId: { $ne: 'brankas' } }).select('akunId namaAkun group saldo iconFile').sort('namaAkun').lean(),
    Saldo.find({ cabang: ke._id, isActive: true, akunId: { $ne: 'brankas' } }).select('akunId namaAkun group saldo iconFile').sort('namaAkun').lean(),
  ]);
  const cocok = buatPencocok(tujuan);
  res.json({ success: true, data: {
    barang: asal.map(b => {
      const t = cocok(b);
      const modal = (b.stockBatches || []).filter(x => x.remainingQty > 0).sort((x, y) => x.receivedDate - y.receivedDate)[0]?.purchasePrice ?? b.purchasePrice ?? 0;
      return {
        _id: b._id, kode: b.code, nama: b.name, unit: b.unit, stok: b.stock || 0, minStok: b.minStock ?? 5,
        modal: p.owner || p.izin.modal ? modal : null,
        tujuan: t && { nama: t.name, stok: t.stock || 0, bentrok: t.type !== 'fisik' },
      };
    }),
    akunDari,
    // Admin tidak perlu melihat isi saldo cabang lain.
    akunKe: p.owner ? akunKe : akunKe.map(a => ({ ...a, saldo: null })),
  } });
});

// GET / : riwayat, terbaru dulu
exports.riwayat = jalan(async (req, res) => {
  const p = await kenaliPengirim(req);
  const saring = { owner: p.ownerId, ...(!p.owner && { $or: [{ dari: p.cabangId }, { ke: p.cabangId }] }) };
  const page = Math.max(1, parseInt(req.query.page, 10) || 1), limit = 20;
  const [data, total] = await Promise.all([
    TransferCabang.find(saring).sort('-createdAt').skip((page - 1) * limit).limit(limit).lean(),
    TransferCabang.countDocuments(saring),
  ]);
  res.json({ success: true, data: data.map(t => tampilan(t, p)), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

// GET /masuk : barang yang menunggu diterima di cabang pemakai (pita di layar kasir)
exports.masuk = jalan(async (req, res) => {
  const cabangId = req.user.cabang?._id;
  if (!['admin', 'karyawan'].includes(req.user.role) || !cabangId) return res.json({ success: true, data: [] });
  const data = await TransferCabang.find({ ke: cabangId, jenis: 'barang', status: 'dikirim' }).sort('createdAt').lean();
  const p = { owner: false, cabangId: String(cabangId), izin: { transfer: false, modal: false } };
  return res.json({ success: true, data: data.map(t => tampilan(t, p)) });
});

const catatStok = (produk, type, quantity, nilai, notes, user, session) => StockLog.create([{
  product: produk._id, productCode: produk.code, productName: produk.name,
  type, quantity, purchasePrice: quantity ? nilai / quantity : 0, notes, createdBy: user._id,
}], { session });

const kunciSah = (k) => (typeof k === 'string' && k.length >= 8 && k.length <= 64 ? k : tolak(400, 'Muat ulang halaman lalu coba lagi'));
// Ketukan ganda: permintaan kedua mendapat transfer yang sama, bukan membuat yang baru.
async function buatSekali(ownerId, kunci, kerja) {
  const ada = () => TransferCabang.findOne({ owner: ownerId, kunci }).lean();
  const lama = await ada();
  if (lama) return { t: lama, baru: false };
  try { return { t: await dalamTransaksi(kerja), baru: true }; } catch (err) {
    // Ketukan kedua bisa gagal karena stok/saldonya sudah dipakai ketukan pertama.
    const t = await ada();
    if (t) return { t, baru: false };
    throw err;
  }
}

// POST /barang { dari, ke, items: [{ produk, jumlah }], kunci }
exports.kirimBarang = jalan(async (req, res) => {
  const p = await kenaliPengirim(req);
  const [dari, ke] = await duaCabang(p, req.body.dari, req.body.ke);
  const kunci = kunciSah(req.body.kunci);
  const { items } = req.body;
  if (!Array.isArray(items) || !items.length) tolak(400, 'Pilih barang yang mau dikirim');
  if (items.length > 200) tolak(400, 'Paling banyak 200 jenis barang sekali kirim');
  if (items.some(i => !idSah(i?.produk) || !(bulat(i.jumlah) > 0))) tolak(400, 'Jumlah barang tidak valid');
  if (new Set(items.map(i => i.produk)).size !== items.length) tolak(400, 'Ada barang yang tercantum dua kali');

  const { t, baru } = await buatSekali(p.ownerId, kunci, async (session) => {
    const [asal, tujuan] = [
      await Product.find({ _id: { $in: items.map(i => i.produk) }, cabang: dari._id, type: 'fisik', isActive: true }).session(session),
      await Product.find({ cabang: ke._id }).select('code name type isActive').session(session).lean(),
    ];
    const cocok = buatPencocok(tujuan);
    const isi = [];
    for (const i of items) {
      const b = asal.find(x => String(x._id) === i.produk) || tolak(404, 'Ada barang yang tidak ditemukan. Muat ulang halaman.');
      if (b.stock < i.jumlah) tolak(400, `Stok ${b.name} di ${dari.nama} tinggal ${b.stock}`);
      if (cocok(b)?.type && cocok(b).type !== 'fisik') tolak(400, `Kode ${b.code} di ${ke.nama} dipakai produk lain yang bukan barang`);
      let terpakai;
      try { ({ terpakai } = deductStockFIFO(b, i.jumlah)); } catch (err) { tolak(400, err.message); }
      await b.save({ session });
      const nilai = nilaiBatch(terpakai);
      await catatStok(b, 'keluar', i.jumlah, nilai, `Transfer ke ${ke.nama}`, req.user, session);
      isi.push({
        produk: b._id, kode: b.code, nama: b.name, unit: b.unit, jumlah: i.jumlah, batch: terpakai, nilai,
        salinan: {
          category: b.category, description: b.description, sellPrice: b.sellPrice, hargaGrosir: b.hargaGrosir || 0,
          minStock: b.minStock, unit: b.unit, provider: b.provider, denomination: b.denomination,
        },
      });
    }
    const [t] = await TransferCabang.create([{
      owner: p.ownerId, jenis: 'barang', dari: dari._id, ke: ke._id, dariNama: dari.nama, keNama: ke.nama,
      status: 'dikirim', items: isi, nilai: isi.reduce((s, x) => s + x.nilai, 0),
      oleh: req.user._id, olehNama: req.user.name, kunci,
    }], { session });
    return t.toObject();
  });

  const jumlah = t.items.reduce((s, i) => s + i.jumlah, 0);
  if (baru) {
    req.app.get('io')?.emit('stockUpdated');
    kabariHP({ cabang: ke._id, role: { $in: ['admin', 'karyawan'] } }, {
      judul: `Barang datang dari ${dari.nama}`, isi: `${jumlah} barang dikirim. Hitung lalu tekan Terima di aplikasi.`,
      data: { jenis: 'barang_datang' },
    });
  }
  res.status(201).json({ success: true, data: tampilan(t, p), message: `${jumlah} barang dikirim ke ${ke.nama}` });
});

// Hanya satu orang yang bisa menyelesaikan satu transfer: status diperiksa dan diubah sekaligus.
async function ambilAlih(saring, ubah, session, pesan) {
  const t = await TransferCabang.findOneAndUpdate(saring, { $set: ubah }, { new: false, session });
  return t || tolak(409, pesan);
}
async function kembalikanKeAsal(t, potongan, notes, user, session) {
  for (const { item, batch } of potongan) {
    const jumlah = batch.reduce((s, b) => s + b.jumlah, 0);
    if (!jumlah) continue;
    const b = await Product.findOne({ _id: item.produk, cabang: t.dari }).session(session);
    if (!b) tolak(400, `${item.nama} sudah dihapus dari ${t.dariNama}, stoknya tidak bisa dikembalikan`);
    batch.forEach(x => b.stockBatches.push({ quantity: x.jumlah, remainingQty: x.jumlah, purchasePrice: x.modal || 0, receivedDate: x.masuk || new Date(), expiryDate: x.expiryDate || null, notes }));
    b.stock = (b.stock || 0) + jumlah;
    await b.save({ session });
    await catatStok(b, 'masuk', jumlah, nilaiBatch(batch), notes, user, session);
  }
}

// POST /:id/terima { items: [{ _id, diterima }] }
exports.terima = jalan(async (req, res) => {
  const p = await kenali(req);
  if (!idSah(req.params.id)) tolak(404, 'Transfer tidak ditemukan');
  const kiriman = Array.isArray(req.body.items) ? req.body.items : [];
  const saring = { _id: req.params.id, owner: p.ownerId, jenis: 'barang', ...(!p.owner && { ke: p.cabangId }) };
  if (!await TransferCabang.exists(saring)) tolak(404, 'Transfer tidak ditemukan');

  const { t, kurang } = await dalamTransaksi(async (session) => {
    const t = await ambilAlih({ ...saring, status: 'dikirim' },
      { status: 'selesai', diterimaNama: req.user.name, diterimaPada: new Date() }, session, 'Kiriman ini sudah diterima atau dibatalkan');
    const cocok = buatPencocok(await Product.find({ cabang: t.ke }).select('code name type isActive').session(session).lean());
    let kurang = 0;
    for (const item of t.items) {
      const n = bulat(kiriman.find(k => String(k?._id) === String(item._id))?.diterima);
      if (!(n >= 0 && n <= item.jumlah)) tolak(400, `Isi jumlah ${item.nama} yang diterima, paling banyak ${item.jumlah}`);
      item.diterima = n;
      kurang += item.jumlah - n;
      if (!n) continue;
      const { sampai } = bagiBatch(item.batch, n);
      const ada = cocok({ code: item.kode, name: item.nama });
      if (ada && ada.type !== 'fisik') tolak(400, `Kode ${item.kode} di ${t.keNama} dipakai produk lain yang bukan barang`);
      const b = ada ? await Product.findById(ada._id).session(session)
        : new Product({ ...item.salinan, code: item.kode, name: item.nama, type: 'fisik', stock: 0, cabang: t.ke });
      sampai.forEach(x => b.stockBatches.push({ quantity: x.jumlah, remainingQty: x.jumlah, purchasePrice: x.modal || 0, receivedDate: new Date(), expiryDate: x.expiryDate || null, notes: `Transfer dari ${t.dariNama}` }));
      if (!b.purchasePrice) b.purchasePrice = sampai[sampai.length - 1]?.modal || 0; // modal yang tampil di halaman Stok
      b.stock = (b.stock || 0) + n;
      b.isActive = true;
      await b.save({ session });
      item.tujuan = b._id;
      await catatStok(b, 'masuk', n, nilaiBatch(sampai), `Transfer dari ${t.dariNama}`, req.user, session);
    }
    t.status = kurang ? 'kurang' : 'selesai';
    t.diterimaNama = req.user.name;
    t.diterimaPada = new Date();
    await t.save({ session });
    return { t: t.toObject(), kurang };
  });

  req.app.get('io')?.emit('stockUpdated');
  if (kurang) kabariHP({ _id: t.owner }, {
    judul: `Barang kurang ${kurang} · ${t.keNama}`, isi: `Kiriman dari ${t.dariNama} tidak lengkap. Buka Transfer Cabang untuk memutuskan sisanya.`,
    data: { jenis: 'transfer_kurang' },
  });
  res.json({ success: true, data: tampilan(t, p), kurang, message: kurang ? `Diterima, kurang ${kurang} barang` : 'Semua barang diterima' });
});

// POST /:id/batal
exports.batal = jalan(async (req, res) => {
  const p = await kenaliPengirim(req);
  if (!idSah(req.params.id)) tolak(404, 'Transfer tidak ditemukan');
  const saring = { _id: req.params.id, owner: p.ownerId, ...(!p.owner && { dari: p.cabangId }) };
  const awal = await TransferCabang.findOne(saring).lean() || tolak(404, 'Transfer tidak ditemukan');
  const t = await dalamTransaksi(async (session) => {
    const barang = awal.jenis === 'barang';
    const t = await ambilAlih({ ...saring, status: barang ? 'dikirim' : 'selesai' },
      { status: 'batal', dibatalkanNama: req.user.name, dibatalkanPada: new Date() }, session,
      barang ? 'Barang sudah diterima atau dibatalkan. Kirim balik lewat transfer baru.' : 'Transfer ini sudah dibatalkan');
    if (barang) {
      await kembalikanKeAsal(t, t.items.map(item => ({ item, batch: item.batch })), `Transfer ke ${t.keNama} dibatalkan`, req.user, session);
    } else {
      const ket = `Batal transfer ${t.dariNama} ke ${t.keNama}`;
      const { saldoAfter } = await ubahSaldo(t.akunKe, { delta: -t.nilai, keterangan: ket, createdBy: req.user._id }, session);
      if (saldoAfter < 0) tolak(400, `Saldo ${t.akunKeNama} di ${t.keNama} sudah terpakai, tidak cukup untuk dibatalkan`);
      await ubahSaldo(t.akunDari, { delta: t.nilai + t.biaya, keterangan: ket, createdBy: req.user._id }, session);
    }
    return { ...t.toObject(), status: 'batal', dibatalkanNama: req.user.name };
  });
  req.app.get('io')?.emit(t.jenis === 'barang' ? 'stockUpdated' : 'saldoUpdated');
  res.json({ success: true, data: tampilan(t, p), message: 'Transfer dibatalkan' });
});

// POST /:id/putuskan { putusan: 'kembali' | 'hilang' } : sisa barang yang tidak sampai, hanya owner
exports.putuskan = jalan(async (req, res) => {
  const p = await kenali(req);
  if (!p.owner) tolak(403, 'Hanya Owner yang bisa memutuskan barang yang kurang');
  const { putusan } = req.body;
  if (!idSah(req.params.id) || !['kembali', 'hilang'].includes(putusan)) tolak(400, 'Pilihan tidak dikenal');
  const t = await dalamTransaksi(async (session) => {
    const t = await ambilAlih({ _id: req.params.id, owner: p.ownerId, status: 'kurang', putusan: null }, { putusan }, session, 'Kekurangan ini sudah diputuskan');
    if (putusan === 'kembali') {
      await kembalikanKeAsal(t, t.items.map(item => ({ item, batch: bagiBatch(item.batch, item.diterima).sisa })),
        `Tidak sampai ke ${t.keNama}, dikembalikan`, req.user, session);
    }
    return { ...t.toObject(), putusan };
  });
  req.app.get('io')?.emit('stockUpdated');
  res.json({ success: true, data: tampilan(t, p), message: putusan === 'kembali' ? `Stok ${t.dariNama} dikembalikan` : 'Dicatat hilang' });
});

// POST /saldo { dari, ke, akunDari, akunKe, nominal, biaya, kunci }
exports.kirimSaldo = jalan(async (req, res) => {
  const p = await kenaliPengirim(req);
  const [dari, ke] = await duaCabang(p, req.body.dari, req.body.ke);
  const kunci = kunciSah(req.body.kunci);
  const nominal = bulat(req.body.nominal), biaya = bulat(req.body.biaya ?? 0);
  if (!(nominal > 0)) tolak(400, 'Isi nominal transfer');
  if (!(biaya >= 0)) tolak(400, 'Biaya admin tidak valid');
  if (!idSah(req.body.akunDari) || !idSah(req.body.akunKe)) tolak(400, 'Pilih akun asal dan tujuan');

  const { t, baru } = await buatSekali(p.ownerId, kunci, async (session) => {
    const cari = (id, cabang) => Saldo.findOne({ _id: id, cabang: cabang._id, isActive: true, akunId: { $ne: 'brankas' } }).select('namaAkun saldo').session(session).lean();
    const a = await cari(req.body.akunDari, dari) || tolak(404, 'Akun asal tidak ditemukan');
    const b = await cari(req.body.akunKe, ke) || tolak(404, 'Akun tujuan tidak ditemukan');
    const oleh = { createdBy: req.user._id };
    let { saldoAfter } = await ubahSaldo(a._id, { delta: -nominal, keterangan: `Transfer ke ${ke.nama} (${b.namaAkun})`, ...oleh }, session);
    if (biaya) ({ saldoAfter } = await ubahSaldo(a._id, { delta: -biaya, keterangan: `Biaya admin transfer ke ${ke.nama}`, ...oleh }, session));
    if (saldoAfter < 0) tolak(400, `Saldo ${a.namaAkun} di ${dari.nama} tidak cukup, tinggal ${rp(a.saldo)}`);
    await ubahSaldo(b._id, { delta: nominal, keterangan: `Transfer dari ${dari.nama} (${a.namaAkun})`, ...oleh }, session);
    const [t] = await TransferCabang.create([{
      owner: p.ownerId, jenis: 'saldo', dari: dari._id, ke: ke._id, dariNama: dari.nama, keNama: ke.nama,
      status: 'selesai', nilai: nominal, biaya, akunDari: a._id, akunKe: b._id, akunDariNama: a.namaAkun, akunKeNama: b.namaAkun,
      oleh: req.user._id, olehNama: req.user.name, kunci,
    }], { session });
    return t.toObject();
  });
  if (baru) req.app.get('io')?.emit('saldoUpdated');
  res.status(201).json({ success: true, data: tampilan(t, p), message: `${t.akunDariNama} ${rp(t.nilai)} pindah ke ${ke.nama}` });
});
