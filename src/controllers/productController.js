const mongoose = require('mongoose');
const Product = require('../models/Product');
const Cabang = require('../models/Cabang');
const { StockLog } = require('../models/index');
const KategoriProduk = require('../models/KategoriProduk');
const { kategoriSah, kunciKategori } = require('../utils/kategoriProduk');
const { dalamTransaksi } = require('../utils/saldo');

const KATEGORI_SALAH = 'Kategori tidak ada di daftar. Pilih kategori lain.';

exports.getProducts = async (req, res) => {
  try {
    const { category, type, search, lowStock } = req.query;
    const cabangQ = req.cabangFilter || {};
    let query = { ...cabangQ };
    if (category) query.category = category;
    if (type) query.type = type;
    if (search) query.$or = [
      { name: { $regex: search, $options: 'i' } },
      { code: { $regex: search, $options: 'i' } }
    ];
    if (lowStock === 'true') {
      const { Settings } = require('../models/index');
      const settings = await Settings.findOne(req.cabangFilter || {});
      const minStockAlert = settings?.minStockAlert || 5;
      query.$expr = { $lte: ['$stock', { $ifNull: ['$minStock', minStockAlert] }] };
    }
    const products = await Product.find(query).sort('name');
    res.json({ success: true, data: products });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Produk yang modalnya lebih tinggi dari harga ecer / grosir (peringatan untuk admin)
exports.getHargaRugi = async (req, res) => {
  try {
    if (!req.izin.modal) return res.json({ success: true, data: [], count: 0 });
    const { cekHargaRugi } = require('../utils/hargaRugi');
    const products = await Product.find({
      ...(req.cabangFilter || {}), type: 'fisik', isActive: true, stock: { $gt: 0 },
    }).select('code name type stock purchasePrice sellPrice hargaGrosir stockBatches').lean();
    const data = [];
    for (const p of products) {
      const rugi = cekHargaRugi(p);
      if (rugi) data.push({ _id: p._id, code: p.code, name: p.name, sellPrice: p.sellPrice, hargaGrosir: p.hargaGrosir || 0, ...rugi });
    }
    res.json({ success: true, data, count: data.length });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.getProductByCode = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const product = await Product.findOne({ code: req.params.code.toUpperCase(), ...cabangQ });
    if (!product) return res.status(404).json({ success: false, message: 'Produk tidak ditemukan' });
    res.json({ success: true, data: product });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.createProduct = async (req, res) => {
  try {
    const { code, name, category, type, sellPrice, hargaGrosir, purchasePrice, stock, minStock, provider, denomination, description, unit, pointValue } = req.body;

    const cabangQ = req.cabangFilter || {}; const existing = await Product.findOne({ code: code.toUpperCase(), ...cabangQ });
    if (existing) return res.status(400).json({ success: false, message: 'Kode produk sudah digunakan' });

    const kategori = await kategoriSah(req.user, category, type || 'fisik');
    if (!kategori) return res.status(400).json({ success: false, message: KATEGORI_SALAH });

    // Dulu stok tanpa modal dibuang diam-diam, jadi produknya masuk dengan stok 0
    const stokAwal = type === 'fisik' ? Number(stock) || 0 : 0;
    const modal = Number(purchasePrice) || 0;
    if (stokAwal < 0 || !Number.isInteger(stokAwal)) return res.status(400).json({ success: false, message: 'Stok awal harus angka bulat' });
    if (stokAwal && modal <= 0) return res.status(400).json({ success: false, message: 'Isi harga modal dulu, karena stok awalnya diisi' });

    const productData = {
      code: code.toUpperCase(), name, category: kategori, type, sellPrice, minStock,
      provider, denomination, description, unit,
      pointValue: Math.max(0, Math.round(Number(pointValue) || 0)),
      cabang: req.user.role !== 'superadmin' ? req.user.cabang?._id : null,
    };

    // hargaGrosir hanya relevan untuk produk fisik
    if (type === 'fisik' && hargaGrosir !== undefined) {
      productData.hargaGrosir = Number(hargaGrosir) || 0;
    }

    if (type === 'fisik' && modal > 0) productData.purchasePrice = modal; // modal terakhir, yang tampil di halaman Stok
    if (stokAwal) {
      productData.stock = stokAwal;
      productData.stockBatches = [{ quantity: stokAwal, remainingQty: stokAwal, purchasePrice: modal }];
    } else if (type === 'digital') {
      productData.purchasePrice = purchasePrice;
    }

    const product = await Product.create(productData);

    if (stokAwal) {
      await StockLog.create({
        product: product._id, productCode: product.code, productName: product.name,
        type: 'masuk', quantity: stokAwal, purchasePrice: modal, notes: 'Stok awal', createdBy: req.user._id
      });
    }

    res.status(201).json({ success: true, data: product });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Owner: salin produk dari cabang lain miliknya ke cabang yang sedang dipilih.
// Stok mulai 0. Kode yang sudah ada di cabang tujuan dilewati, tidak ditimpa.
const sedangImpor = new Set(); // cegah klik ganda membuat produk dobel (server satu proses)
const rapikanKode = (k) => String(k || '').trim().toUpperCase();

exports.importProducts = async (req, res) => {
  const { dariCabang, productIds } = req.body;
  const tujuan = String(req.user.cabang._id);
  if (typeof dariCabang !== 'string' || !mongoose.isValidObjectId(dariCabang)) {
    return res.status(400).json({ success: false, message: 'Pilih cabang asal' });
  }
  if (dariCabang === tujuan) {
    return res.status(400).json({ success: false, message: 'Cabang asal dan tujuan tidak boleh sama' });
  }
  if (!Array.isArray(productIds) || !productIds.length
    || !productIds.every(id => typeof id === 'string' && mongoose.isValidObjectId(id))) {
    return res.status(400).json({ success: false, message: 'Pilih produk yang mau diimpor' });
  }
  if (sedangImpor.has(tujuan)) {
    return res.status(409).json({ success: false, message: 'Impor ke cabang ini masih berjalan, tunggu sebentar' });
  }
  sedangImpor.add(tujuan);
  try {
    const asal = await Cabang.findOne({ _id: dariCabang, owner: req.user._id }).select('nama').lean();
    if (!asal) return res.status(403).json({ success: false, message: 'Cabang asal bukan milik kamu' });

    const [sumber, sudahAda] = await Promise.all([
      Product.find({ _id: { $in: productIds }, cabang: asal._id, isActive: { $ne: false } }).sort('name').lean(),
      Product.find({ cabang: req.user.cabang._id }).select('code').lean(),
    ]);
    const kode = new Set(sudahAda.map(p => rapikanKode(p.code)));
    const baru = [], gagal = [];
    let dilewati = 0;
    for (const p of sumber) {
      const k = rapikanKode(p.code);
      if (kode.has(k)) { dilewati++; continue; }
      const salinan = new Product({
        code: k, name: p.name, category: p.category, type: p.type, description: p.description,
        sellPrice: p.sellPrice, minStock: p.minStock, unit: p.unit,
        provider: p.provider, denomination: p.denomination, cabang: req.user.cabang._id,
        // Modal barang fisik datang dari pembelian di cabang tujuan, jadi tidak ikut disalin
        ...(p.type === 'fisik' ? { hargaGrosir: p.hargaGrosir || 0 } : { purchasePrice: p.purchasePrice }),
      });
      // Produk lama bisa punya data yang sudah tidak sah; laporkan, jangan gagalkan semuanya
      if (salinan.validateSync()) { gagal.push(p.name || p.code); continue; }
      kode.add(k);
      baru.push(salinan);
    }
    if (baru.length) await Product.insertMany(baru);
    res.status(201).json({ success: true, data: { diimpor: baru.length, dilewati, gagal } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  } finally {
    sedangImpor.delete(tujuan);
  }
};

// Owner: produk dari file Excel (dibaca di aplikasi, dikirim bertahap paling banyak 200 baris).
// Yang sudah ada dilewati, jadi mengirim ulang file yang sama tidak menggandakan stok.
// Seperti "Stok awal" saat menambah produk, saldo dan kas tidak berubah.
const KATEGORI_FISIK = ['kartu_perdana', 'voucher_data', 'aksesoris', 'parfum', 'sparepart', 'lainnya'];
const rapikanNama = (n) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase();
const bulat = (n, min, maks) => Number.isInteger(n) && n >= min && n <= maks;

exports.importExcel = async (req, res) => {
  const { items } = req.body;
  if (!Array.isArray(items) || !items.length || items.length > 200) {
    return res.status(400).json({ success: false, message: 'Kirim 1 sampai 200 produk' });
  }
  const salah = items.findIndex(i => !i
    || typeof i.nama !== 'string' || !i.nama.trim() || i.nama.length > 150
    || typeof i.kode !== 'string' || i.kode.length > 50
    || typeof i.kategori !== 'string'
    || !bulat(i.jual, 1, 1e9) || !bulat(i.modal, 0, 1e9) || !bulat(i.grosir, 0, 1e9)
    || !bulat(i.stok, 0, 1e5) || !bulat(i.minStok, 0, 1e5)
    || (i.stok > 0 && !i.modal)); // tanpa modal, laba penjualannya salah
  if (salah >= 0) {
    return res.status(400).json({ success: false, message: `Data produk ke-${salah + 1} belum benar. Periksa lagi filenya.` });
  }
  const cabang = req.user.cabang._id;
  const tujuan = String(cabang);
  if (sedangImpor.has(tujuan)) {
    return res.status(409).json({ success: false, message: 'Impor ke cabang ini masih berjalan, tunggu sebentar' });
  }
  sedangImpor.add(tujuan);
  let session;
  try {
    const ada = await Product.find({ cabang }).select('code name').lean();
    const sendiri = new Map((await KategoriProduk.find({ owner: req.user._id }).lean()).map(k => [k.kunci, k.nama]));
    const kategori = (k) => (KATEGORI_FISIK.includes(k) ? k : sendiri.get(kunciKategori(k)));
    const asing = items.find(i => !kategori(i.kategori));
    if (asing) return res.status(400).json({ success: false, message: `Kategori "${asing.kategori.slice(0, 30)}" tidak ada di daftar` });
    const kode = new Set(ada.map(p => rapikanKode(p.code)));
    const nama = new Set(ada.map(p => rapikanNama(p.name)));
    // Kode dari file dipesan dulu supaya kode otomatis tidak memakainya
    const dariFile = new Set(items.map(i => rapikanKode(i.kode)));
    let urut = 0;
    const kodeOtomatis = () => {
      let k;
      do { urut++; k = `BRG${String(urut).padStart(4, '0')}`; } while (kode.has(k) || dariFile.has(k));
      return k;
    };
    const baru = [], log = [];
    let dilewati = 0;
    for (const i of items) {
      const k = rapikanKode(i.kode);
      if (k ? kode.has(k) : nama.has(rapikanNama(i.nama))) { dilewati++; continue; }
      const p = new Product({
        code: k || kodeOtomatis(), name: i.nama.trim().replace(/\s+/g, ' '), category: kategori(i.kategori), type: 'fisik',
        sellPrice: i.jual, hargaGrosir: i.grosir, minStock: i.minStok, cabang, stock: i.stok,
        purchasePrice: i.modal, // modal terakhir, yang tampil di halaman Stok
        stockBatches: i.stok ? [{ quantity: i.stok, remainingQty: i.stok, purchasePrice: i.modal }] : [],
      });
      kode.add(p.code);
      nama.add(rapikanNama(p.name));
      baru.push(p);
      if (i.stok) log.push({
        product: p._id, productCode: p.code, productName: p.name, type: 'masuk',
        quantity: i.stok, purchasePrice: i.modal, notes: 'Stok awal dari Excel', createdBy: req.user._id,
      });
    }
    if (baru.length) {
      session = await mongoose.startSession();
      await session.withTransaction(async () => {
        await Product.insertMany(baru, { session });
        if (log.length) await StockLog.insertMany(log, { session });
      });
    }
    res.status(201).json({ success: true, data: { diimpor: baru.length, dilewati } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  } finally {
    sedangImpor.delete(tujuan);
    if (session) session.endSession();
  }
};

exports.updateProduct = async (req, res) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, ...(req.cabangFilter || {}) });
    if (!product) return res.status(404).json({ success: false, message: 'Produk tidak ditemukan' });

    const fields = ['name', 'code', 'type', 'category', 'sellPrice', 'minStock', 'provider',
                    'denomination', 'description', 'unit', 'isActive', 'earnPoints', 'pointValue'];

    // Hanya update field yang dikirim (tidak undefined)
    fields.forEach(f => {
      if (req.body[f] !== undefined) product[f] = req.body[f];
    });

    // Kategori lama yang tidak diganti tetap boleh disimpan
    if (product.isModified('category') || product.isModified('type')) {
      const kategori = await kategoriSah(req.user, product.category, product.type);
      if (!kategori) return res.status(400).json({ success: false, message: KATEGORI_SALAH });
      product.category = kategori;
    }

    // purchasePrice hanya untuk digital & jasa
    if (req.body.purchasePrice !== undefined && product.type !== 'fisik') {
      product.purchasePrice = req.body.purchasePrice;
    }

    // sellPrice & minStock pastikan angka
    if (req.body.sellPrice !== undefined) product.sellPrice = Number(req.body.sellPrice);
    if (req.body.minStock !== undefined) product.set({ minStock: Number(req.body.minStock) });

    // hargaGrosir hanya untuk produk fisik
    if (req.body.hargaGrosir !== undefined && product.type === 'fisik') {
      product.hargaGrosir = Number(req.body.hargaGrosir) || 0;
    }
    

    await product.save();
    res.json({ success: true, data: product });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.deleteProduct = async (req, res) => {
  try {
    const product = await Product.findOneAndDelete({ _id: req.params.id, ...(req.cabangFilter || {}) });
    if (!product) return res.status(404).json({ success: false, message: 'Produk tidak ditemukan' });
    res.json({ success: true, message: 'Produk dihapus' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Tambah stok masuk (FIFO: buat batch baru)
exports.toggleEarnPoints = async (req, res) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, ...(req.cabangFilter || {}) });
    if (!product) return res.status(404).json({ success: false, message: 'Produk tidak ditemukan' });
    product.earnPoints = !product.earnPoints;
    await product.save();
    res.json({ success: true, data: { earnPoints: product.earnPoints } });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.addStock = async (req, res) => {
  try {
    const { quantity, purchasePrice, notes, expiryDate } = req.body;
    const qty   = parseInt(quantity);
    const price = parseFloat(purchasePrice);

    if (!qty || qty <= 0)   return res.status(400).json({ success: false, message: 'Jumlah stok harus lebih dari 0' });
    if (!price || price < 0) return res.status(400).json({ success: false, message: 'Harga modal tidak valid' });

    const batchData = { quantity: qty, remainingQty: qty, purchasePrice: price };
    if (expiryDate) batchData.expiryDate = new Date(expiryDate);

    // Satu transaksi database, supaya tidak saling menimpa dengan penjualan pada saat yang sama.
    const product = await dalamTransaksi(async (session) => {
      const p = await Product.findOne({ _id: req.params.id, ...(req.cabangFilter || {}) }).session(session);
      if (!p) throw Object.assign(new Error('Produk tidak ditemukan'), { status: 404 });
      if (p.type !== 'fisik') throw Object.assign(new Error('Hanya produk fisik yang memiliki stok'), { status: 400 });

      p.stockBatches.push(batchData);
      p.stock = (p.stock || 0) + qty;
      await p.save({ session });

      await StockLog.create([{
        product: p._id, productCode: p.code, productName: p.name,
        type: 'masuk', quantity: qty, purchasePrice: price, notes, createdBy: req.user._id
      }], { session });
      return p;
    });

    const io = req.app.get('io');
    io?.emit('stockUpdated', { productId: product._id, stock: product.stock });

    res.json({ success: true, data: product, message: 'Stok berhasil ditambahkan' });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
};

exports.getStockLogs = async (req, res) => {
  try {
    const milikCabang = await Product.exists({ _id: req.params.id, ...(req.cabangFilter || {}) });
    if (!milikCabang) return res.status(404).json({ success: false, message: 'Produk tidak ditemukan' });
    const logs = await StockLog.find({ product: req.params.id }).sort('-createdAt').limit(50);
    res.json({ success: true, data: logs });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ── Set poin massal untuk semua produk fisik ─────────────────
exports.bulkSetPointValue = async (req, res) => {
  try {
    const { pointValue } = req.body;
    if (pointValue === undefined || pointValue < 0) return res.status(400).json({ success: false, message: 'Nilai poin tidak valid' });
    const cabangQ = req.cabangFilter || {};
    const result = await Product.updateMany(
      { type: 'fisik', ...cabangQ },
      { $set: { pointValue: Number(pointValue) } }
    );
    res.json({ success: true, message: `${result.modifiedCount} produk fisik diupdate`, modifiedCount: result.modifiedCount });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.getLowStock = async (req, res) => {
  try {
    const { Settings } = require('../models/index');
    const cabangQ = req.cabangFilter || {};
    const settings = await Settings.findOne(cabangQ);
    const lowStockThreshold = settings?.lowStockThreshold || 5;

    const products = await Product.find({
      type: 'fisik',
      isActive: true,
      ...cabangQ,
      $expr: { $lte: ['$stock', { $ifNull: ['$minStock', lowStockThreshold] }] }
    }).select('code name stock minStock category');

    res.json({ success: true, data: products, count: products.length });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};
