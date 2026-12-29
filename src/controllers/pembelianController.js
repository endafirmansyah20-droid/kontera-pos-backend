const mongoose = require('mongoose');
const Pembelian = require('../models/Pembelian');
const Product = require('../models/Product');
const Saldo = require('../models/Saldo');
const { StockLog } = require('../models/index');
const { sesuaikanBatch } = require('../utils/batchPembelian');
const { dalamTransaksi } = require('../utils/saldo');

// Stok dan catatan pembelian disimpan sebagai satu transaksi database: kalau bersamaan dengan
// penjualan atau pembelian lain, diulang dari stok terbaru, jadi tidak saling menimpa.
// `tolakDengan` membatalkan semuanya lalu mengirim isi `badan` sebagai jawaban.
const tolakDengan = (status, badan) => { throw Object.assign(new Error(badan.message), { status, badan: { success: false, ...badan } }); };
const jawabGagal = (res, err) => res.status(err.status || 500).json(err.badan || { success: false, message: err.message });

// Barang yang akan dikurangi lebih banyak daripada stok yang tersisa (sebagian sudah
// terjual). Tanpa peringatan ini stoknya diam-diam menjadi 0.
// itemsBaru [] = seluruh pembelian dibatalkan.
async function cariStokKurang(itemsLama, itemsBaru, session) {
  const jumlahPer = (items) => {
    const m = new Map();
    for (const i of items) m.set(String(i.product), (m.get(String(i.product)) || 0) + Number(i.jumlah));
    return m;
  };
  const lama = jumlahPer(itemsLama);
  const baru = jumlahPer(itemsBaru);
  const kurang = [];
  for (const [id, jumlahLama] of lama) {
    const dikurangi = jumlahLama - (baru.get(id) || 0);
    if (dikurangi <= 0) continue;
    const product = await Product.findById(id).select('name stock').session(session).lean();
    if (product && dikurangi > (product.stock || 0)) {
      kurang.push({ productId: id, productName: product.name, stok: product.stock || 0, dikurangi });
    }
  }
  return kurang;
}

// Hanya aktif bila aplikasi mengirim cekStok:true, supaya APK lama yang belum punya
// jendela peringatan tetap bekerja seperti biasa. Belum ada data yang berubah saat ini dikirim.
const tolakStokKurang = (stokKurang) => tolakDengan(409, {
  stokKurang, message: 'Jumlah yang dikurangi melebihi sisa stok',
});

// Ubah expiryDate tiap item menjadi Date atau null. undefined dibiarkan (aplikasi lama
// tidak mengirimnya). Return false kalau ada tanggal yang tidak valid.
function rapikanExpiry(items) {
  for (const i of items) {
    if (i.expiryDate === undefined) continue;
    i.expiryDate = i.expiryDate ? new Date(i.expiryDate) : null;
    if (i.expiryDate && isNaN(i.expiryDate)) return false;
  }
  return true;
}

// GET semua pembelian
exports.getAll = async (req, res) => {
  try {
    const { page = 1, limit = 20, search } = req.query;
    const skip = (page - 1) * limit;
    const cabangQ = req.cabangFilter || {};
    const query = search ? {
      ...cabangQ,
      $or: [
        { nomorPO: { $regex: search, $options: 'i' } },
        { supplier: { $regex: search, $options: 'i' } },
      ]
    } : { ...cabangQ };
    const [data, total] = await Promise.all([
      Pembelian.find(query).sort('-tanggal').skip(skip).limit(Number(limit)),
      Pembelian.countDocuments(query)
    ]);
    res.json({ success: true, data, total, pages: Math.ceil(total / limit) });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// POST buat pembelian baru
exports.create = async (req, res) => {
  try {
    const { items, supplier, tanggal, catatan } = req.body;
    if (!items || items.length === 0) return res.status(400).json({ success: false, message: 'Tidak ada item' });
    if (!rapikanExpiry(items)) return res.status(400).json({ success: false, message: 'Tanggal kedaluwarsa tidak valid' });

    const { pembelian, peringatanHarga } = await dalamTransaksi(async (session) => {
      const processedItems = [];
      let totalHarga = 0;
      let totalItem = 0;
      const peringatanHarga = [];
      const pembelianId = new mongoose.Types.ObjectId(); // dicatat di batch stok supaya bisa dikoreksi saat edit

      for (const item of items) {
        const product = await Product.findOne({ _id: item.productId, ...(req.cabangFilter || {}) }).session(session);
        if (!product) continue;

        const hargaModalLama = product.currentPurchasePrice || product.purchasePrice || 0;
        const hargaModalBaru = parseFloat(item.hargaModalBaru);
        const selisihModal = hargaModalBaru - hargaModalLama;
        const perluUpdateHarga = Math.abs(selisihModal) > 0;
        const subtotal = hargaModalBaru * item.jumlah;

        processedItems.push({
          product: product._id,
          productCode: product.code,
          productName: product.name,
          jumlah: item.jumlah,
          hargaModalBaru,
          hargaModalLama,
          hargaJualSekarang: product.sellPrice,
          selisihModal,
          perluUpdateHarga,
          subtotal,
          expiryDate: item.expiryDate || null,
        });

        totalHarga += subtotal;
        totalItem += item.jumlah;

        if (perluUpdateHarga) {
          peringatanHarga.push({
            productId: product._id,
            productName: product.name,
            productCode: product.code,
            hargaJualSekarang: product.sellPrice,
            hargaGrosir: product.hargaGrosir || 0,
            hargaModalLama,
            hargaModalBaru,
            selisihModal,
          });
        }

        // Tambah stok dengan batch baru
        product.stock += item.jumlah;
        product.purchasePrice = hargaModalBaru; // update harga modal
        if (!product.stockBatches) product.stockBatches = [];
        product.stockBatches.push({
          quantity: item.jumlah,
          remainingQty: item.jumlah,
          purchasePrice: hargaModalBaru,
          receivedDate: tanggal ? new Date(tanggal) : new Date(),
          pembelian: pembelianId,
          expiryDate: item.expiryDate || null,
        });
        product.markModified('stockBatches');
        await product.save({ session });

        // Log stok
        await StockLog.create([{
          product: product._id,
          productCode: product.code,
          productName: product.name,
          type: 'masuk',
          quantity: item.jumlah,
          notes: `Pembelian${supplier ? ' dari ' + supplier : ''} | Modal: Rp ${hargaModalBaru.toLocaleString('id-ID')}`,
          createdBy: req.user._id,
        }], { session });
      }

      if (processedItems.length === 0) tolakDengan(404, { message: 'Produk tidak ditemukan di cabang ini' });

      const cabangId = req.user.role === 'superadmin' ? null : (req.user.cabang?._id || req.user.cabang || null);
      const [pembelian] = await Pembelian.create([{
        _id: pembelianId,
        items: processedItems,
        supplier,
        tanggal: tanggal || new Date(),
        totalItem,
        totalHarga,
        catatan,
        createdBy: req.user._id,
        createdByName: req.user.name,
        cabang: cabangId,
      }], { session });
      return { pembelian, peringatanHarga };
    });

    res.status(201).json({
      success: true,
      data: pembelian,
      peringatanHarga,
      message: `Pembelian ${pembelian.nomorPO} berhasil disimpan`
    });
  } catch (err) { jawabGagal(res, err); }
};

// GET detail
exports.getDetail = async (req, res) => {
  try {
    const data = await Pembelian.findById(req.params.id);
    if (!data) return res.status(404).json({ success: false, message: 'Data tidak ditemukan' });
    // Validasi cabang: pembelian.cabang harus match scope req.cabangFilter.cabang.
    // Superadmin (req.cabangFilter = {}) → allow all.
    // Admin/karyawan/owner → scoped ke 1 cabang; harus match pembelian.cabang.
    const scoped = req.cabangFilter?.cabang;
    if (scoped && String(data.cabang) !== String(scoped)) {
      return res.status(403).json({ success: false, message: 'Pembelian bukan milik cabang Anda' });
    }
    res.json({ success: true, data });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// POST update harga jual produk setelah peringatan
exports.updateHargaJual = async (req, res) => {
  try {
    const { updates } = req.body; // [{ productId, hargaJualBaru }]
    for (const u of updates) {
      await Product.findOneAndUpdate({ _id: u.productId, ...(req.cabangFilter || {}) }, { sellPrice: u.hargaJualBaru });
    }
    res.json({ success: true, message: 'Harga jual berhasil diupdate' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// POST batalkan pembelian
exports.batalkan = async (req, res) => {
  try {
    const { alasan } = req.body;
    const pembelian = await dalamTransaksi(async (session) => {
      const pembelian = await Pembelian.findOne({ _id: req.params.id, ...(req.cabangFilter || {}) }).session(session);
      if (!pembelian) tolakDengan(404, { message: 'Data tidak ditemukan' });
      if (pembelian.isBatal) tolakDengan(400, { message: 'Pembelian sudah dibatalkan' });

      if (req.body.cekStok === true) {
        const stokKurang = await cariStokKurang(pembelian.items, [], session);
        if (stokKurang.length) tolakStokKurang(stokKurang);
      }

      // Kembalikan stok
      for (const item of pembelian.items) {
        const product = await Product.findById(item.product).session(session);
        if (!product) continue;

        product.stock -= item.jumlah;
        if (product.stock < 0) product.stock = 0;

        // Hapus batch yang ditambahkan
        if (product.stockBatches?.length > 0) {
          let sisa = item.jumlah;
          for (let i = product.stockBatches.length - 1; i >= 0 && sisa > 0; i--) {
            const ambil = Math.min(product.stockBatches[i].remainingQty, sisa);
            product.stockBatches[i].remainingQty -= ambil;
            sisa -= ambil;
          }
          product.stockBatches = product.stockBatches.filter(b => b.remainingQty > 0);
        }
        product.markModified('stockBatches');
        await product.save({ session });

        await StockLog.create([{
          product: product._id,
          productCode: item.productCode,
          productName: item.productName,
          type: 'keluar',
          quantity: item.jumlah,
          notes: `Batal Pembelian ${pembelian.nomorPO}${alasan ? ': ' + alasan : ''}`,
          createdBy: req.user._id,
        }], { session });
      }

      pembelian.isBatal = true;
      pembelian.alasanBatal = alasan || '';
      pembelian.batalBy = req.user._id;
      pembelian.batalAt = new Date();
      await pembelian.save({ session });
      return pembelian;
    });

    res.json({ success: true, message: `Pembelian ${pembelian.nomorPO} berhasil dibatalkan` });
  } catch (err) { jawabGagal(res, err); }
};
// PUT edit pembelian (admin only)
exports.edit = async (req, res) => {
  try {
    const { supplier, catatan, tanggal, items } = req.body;
    // Cek angka dulu sebelum ada stok yang diubah
    if (items && Array.isArray(items)) {
      for (const i of items) {
        i.jumlah = Number(i.jumlah);
        i.hargaModalBaru = Number(i.hargaModalBaru);
        if (!Number.isInteger(i.jumlah) || i.jumlah < 1) return res.status(400).json({ success: false, message: 'Jumlah barang tidak valid' });
        if (!Number.isFinite(i.hargaModalBaru) || i.hargaModalBaru < 0) return res.status(400).json({ success: false, message: 'Harga modal tidak valid' });
      }
      if (!rapikanExpiry(items)) return res.status(400).json({ success: false, message: 'Tanggal kedaluwarsa tidak valid' });
    }
    const { pembelian, modalTidakBerubah } = await dalamTransaksi(async (session) => {
      const pembelian = await Pembelian.findOne({ _id: req.params.id, ...(req.cabangFilter || {}) }).session(session);
      if (!pembelian) tolakDengan(404, { message: 'Data tidak ditemukan' });
      if (pembelian.isBatal) tolakDengan(400, { message: 'Pembelian yang dibatalkan tidak bisa diedit' });
      if (req.body.cekStok === true && Array.isArray(items)) {
        const stokKurang = await cariStokKurang(pembelian.items, items, session);
        if (stokKurang.length) tolakStokKurang(stokKurang);
      }
      const tanggalLama = pembelian.tanggal;
      const modalTidakBerubah = []; // produk yang stok dari pembelian ini sudah habis

      // Update field dasar
      if (supplier !== undefined) pembelian.supplier = supplier;
      if (catatan !== undefined) pembelian.catatan = catatan;
      // APK lama mengirim balik jam UTC tanpa zona waktu ("2026-12-20T07:41") walau tanggalnya
      // tidak diubah; kalau langsung dibaca sebagai WIB, tanggal pembelian mundur 7 jam tiap diedit.
      const tanggalTetap = tanggalLama && tanggal === new Date(tanggalLama).toISOString().slice(0, 16);
      if (tanggal !== undefined && !tanggalTetap) pembelian.tanggal = new Date(tanggal);

      // Update items jika dikirim
      if (items && Array.isArray(items)) {
        // Proses setiap item lama — rollback stok dulu
        for (const oldItem of pembelian.items) {
          const product = await Product.findById(oldItem.product).session(session);
          if (!product) continue;

          // Cek apakah item ini masih ada di items baru
          const newItem = items.find(i => String(i.product) === String(oldItem.product));

          // Samakan batch stok (modal & jumlah) sebelum product.stock diubah
          const batchAda = sesuaikanBatch(product, {
            pembelianId: pembelian._id, tanggal: tanggalLama, itemLama: oldItem, itemBaru: newItem || null,
          });

          if (!newItem) {
            // Item dihapus — kurangi stok kembali
            product.stock -= oldItem.jumlah;
            if (product.stock < 0) product.stock = 0;
            await StockLog.create([{
              product: product._id, productCode: oldItem.productCode, productName: oldItem.productName,
              type: 'keluar', quantity: oldItem.jumlah,
              notes: `Edit Pembelian ${pembelian.nomorPO}: Item dihapus`,
              createdBy: req.user._id,
            }], { session });
          } else {
            // Item masih ada — hitung selisih jumlah
            const selisihJumlah = newItem.jumlah - oldItem.jumlah;
            if (selisihJumlah !== 0) {
              product.stock += selisihJumlah;
              if (product.stock < 0) product.stock = 0;
              await StockLog.create([{
                product: product._id, productCode: oldItem.productCode, productName: oldItem.productName,
                type: selisihJumlah > 0 ? 'masuk' : 'keluar',
                quantity: Math.abs(selisihJumlah),
                notes: `Edit Pembelian ${pembelian.nomorPO}: Jumlah diubah`,
                createdBy: req.user._id,
              }], { session });
            }
            // Update harga modal produk jika berubah
            if (newItem.hargaModalBaru !== oldItem.hargaModalBaru) {
              // Jangan timpa kalau sudah ada pembelian lebih baru dengan modal lain
              if (!product.purchasePrice || product.purchasePrice === oldItem.hargaModalBaru) {
                product.purchasePrice = newItem.hargaModalBaru;
              }
              if (!batchAda) modalTidakBerubah.push(oldItem.productName);
            }
          }
          await product.save({ session });
        }

        // Rebuild items array
        const updatedItems = [];
        let totalHarga = 0;
        let totalItem = 0;

        for (const ni of items) {
          // Barang lama di pembelian ini selalu dipertahankan; barang lain harus milik cabang ini
          const barangLama = pembelian.items.find(i => String(i.product) === String(ni.product));
          const product = await Product.findOne({ _id: ni.product, ...(barangLama ? {} : (req.cabangFilter || {})) }).session(session);
          if (!product) continue;
          const subtotal = ni.hargaModalBaru * ni.jumlah;
          updatedItems.push({
            product: product._id,
            productCode: product.code,
            productName: product.name,
            jumlah: ni.jumlah,
            hargaModalBaru: ni.hargaModalBaru,
            hargaModalLama: ni.hargaModalLama || ni.hargaModalBaru,
            hargaJualSekarang: product.sellPrice,
            selisihModal: ni.hargaModalBaru - (ni.hargaModalLama || ni.hargaModalBaru),
            perluUpdateHarga: false,
            subtotal,
            expiryDate: (ni.expiryDate === undefined ? barangLama?.expiryDate : ni.expiryDate) || null,
          });
          totalHarga += subtotal;
          totalItem += ni.jumlah;
        }

        pembelian.items = updatedItems;
        pembelian.totalHarga = totalHarga;
        pembelian.totalItem = totalItem;
      }

      await pembelian.save({ session });
      return { pembelian, modalTidakBerubah };
    });
    res.json({ success: true, data: pembelian, modalTidakBerubah, message: `Pembelian ${pembelian.nomorPO} berhasil diupdate` });
  } catch (err) { jawabGagal(res, err); }
};
