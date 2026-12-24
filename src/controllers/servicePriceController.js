const mongoose = require('mongoose');
const ServicePrice = require('../models/ServicePrice');
const Cabang = require('../models/Cabang');

// Resolver cabang untuk create: superadmin dari body, owner validate ownership, lainnya dari user.cabang
async function resolveCabangForCreate(req) {
  if (req.user.role === 'superadmin') {
    return req.body.cabang || null;
  }
  if (req.user.role === 'owner') {
    // ?cabang=<id> sudah dicek milik owner ini di cabangFilterWithOwner
    if (req.query.cabang && req.user.cabang) return req.user.cabang._id;
    if (!req.body.cabang) {
      const err = new Error('Cabang diperlukan');
      err.status = 400;
      throw err;
    }
    if (!mongoose.isValidObjectId(req.body.cabang)) {
      const err = new Error('Cabang tidak valid');
      err.status = 400;
      throw err;
    }
    const owned = await Cabang.findOne({ _id: req.body.cabang, owner: req.user._id });
    if (!owned) {
      const err = new Error('Cabang bukan milik kamu');
      err.status = 403;
      throw err;
    }
    return owned._id;
  }
  return req.user.cabang?._id || req.user.cabang || null;
}

// Normalize hargaList dari body: dukung format baru (hargaList array) & lama (harga + keterangan)
function parseHargaList(body) {
  if (Array.isArray(body.hargaList) && body.hargaList.length > 0) {
    const cleaned = body.hargaList
      .map(h => ({
        harga: Number(h?.harga) || 0,
        keterangan: typeof h?.keterangan === 'string' ? h.keterangan.trim() : '',
      }))
      .filter(h => h.harga > 0);
    return cleaned;
  }
  // Fallback: client lama kirim single harga + keterangan
  if (body.harga !== undefined) {
    const harga = Number(body.harga) || 0;
    if (harga > 0) {
      return [{ harga, keterangan: (body.keterangan || '').trim() }];
    }
  }
  return [];
}

// GET /api/service-price
exports.getServicePrices = async (req, res) => {
  try {
    const { search, merek, isActive } = req.query;
    const cabangQ = req.cabangFilter || {};
    const query = { ...cabangQ };

    if (isActive === 'false') query.isActive = false;
    else if (isActive === 'true') query.isActive = true;
    else query.isActive = true;

    if (merek) query.merek = { $regex: `^${merek}$`, $options: 'i' };

    if (search) {
      query.$or = [
        { tipeHP:         { $regex: search, $options: 'i' } },
        { jenisKerusakan: { $regex: search, $options: 'i' } },
      ];
    }

    const data = await ServicePrice.find(query).sort({ merek: 1, tipeHP: 1, jenisKerusakan: 1 });

    // Group by tipeHP; item tanpa tipeHP masuk ke grup 'Lainnya'
    const groupMap = new Map();
    for (const item of data) {
      const tipe = (item.tipeHP && item.tipeHP.trim()) || 'Lainnya';
      if (!groupMap.has(tipe)) groupMap.set(tipe, []);
      groupMap.get(tipe).push(item);
    }
    const grouped = Array.from(groupMap.entries())
      .map(([tipeHP, items]) => ({ tipeHP, items }))
      .sort((a, b) => a.tipeHP.localeCompare(b.tipeHP));

    res.json({ success: true, data: grouped });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// GET /api/service-price/tipe — list distinct tipeHP untuk dropdown filter
exports.getTipeHPList = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const rawTipes = await ServicePrice.distinct('tipeHP', { ...cabangQ, isActive: true });

    const set = new Set();
    let hasEmpty = false;
    for (const t of rawTipes) {
      const v = (t || '').trim();
      if (v) set.add(v);
      else hasEmpty = true;
    }
    const list = Array.from(set).sort((a, b) => a.localeCompare(b));
    if (hasEmpty) list.push('Lainnya');

    res.json({ success: true, data: list });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// POST /api/service-price
exports.createServicePrice = async (req, res) => {
  try {
    const cabangId = await resolveCabangForCreate(req);
    if (!cabangId) return res.status(400).json({ success: false, message: 'Cabang wajib diisi' });

    const { tipeHP, merek, jenisKerusakan } = req.body;
    const hargaList = parseHargaList(req.body);
    if (hargaList.length === 0) {
      return res.status(400).json({ success: false, message: 'Minimal 1 harga wajib diisi' });
    }

    const saved = await ServicePrice.create({
      tipeHP,
      merek,
      jenisKerusakan,
      hargaList,
      // Mirror ke legacy field agar kode lain yang masih baca `harga` tetap jalan
      harga: hargaList[0].harga,
      keterangan: hargaList[0].keterangan,
      cabang: cabangId,
    });

    res.status(201).json({ success: true, data: saved });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
};

// PUT /api/service-price/massal — simpan banyak harga untuk satu tipe HP sekaligus
// body: { merek, tipeHP, items: [{ id?, jenisKerusakan, harga }] }, harga 0 = dihapus.
// Hanya harga pertama yang diganti: keterangan dan harga lain di hargaList tetap.
exports.simpanMassal = async (req, res) => {
  const tolak = (message) => res.status(400).json({ success: false, message });
  try {
    const cabangId = await resolveCabangForCreate(req);
    if (!cabangId) return tolak('Cabang wajib diisi');
    const teks = (s) => (typeof s === 'string' ? s.trim() : '');
    const merek = teks(req.body.merek), tipeHP = teks(req.body.tipeHP);
    const items = req.body.items;
    if (!Array.isArray(items) || !items.length || items.length > 200) return tolak('Tidak ada harga yang diubah');

    const samakan = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const ada = await ServicePrice.find({ cabang: cabangId, isActive: true });
    const ops = [];
    const baruDipakai = new Set();
    let disimpan = 0, dihapus = 0;

    for (const it of items) {
      const harga = Number(it?.harga);
      if (!Number.isInteger(harga) || harga < 0 || harga > 1e9) return tolak('Harga tidak valid');
      const jenis = teks(it.jenisKerusakan);
      let doc;
      if (it.id) {
        doc = ada.find(d => String(d._id) === String(it.id));
        if (!doc) return res.status(404).json({ success: false, message: 'Ada harga yang sudah dihapus. Muat ulang halaman ini.' });
      } else {
        // Tanpa id tapi ternyata sudah ada (diisi dari perangkat lain): perbarui, jangan dobel
        doc = ada.find(d => samakan(d.tipeHP) === samakan(tipeHP) && samakan(d.jenisKerusakan) === samakan(jenis));
      }

      if (harga === 0) {
        if (it.id) { ops.push({ updateOne: { filter: { _id: doc._id }, update: { $set: { isActive: false } } } }); dihapus += 1; }
        continue;
      }
      if (doc) {
        const lama = doc.toObject().hargaList || [];
        const hargaList = [{ harga, keterangan: lama[0]?.keterangan || '' }, ...lama.slice(1)];
        ops.push({ updateOne: { filter: { _id: doc._id }, update: { $set: { hargaList, harga, keterangan: hargaList[0].keterangan } } } });
      } else {
        if (!merek || !tipeHP || !jenis) return tolak('Merek, tipe HP, dan kerusakan wajib diisi');
        if (baruDipakai.has(samakan(jenis))) return tolak('Kerusakan yang sama terisi dua kali');
        baruDipakai.add(samakan(jenis));
        ops.push({ insertOne: { document: { merek, tipeHP, jenisKerusakan: jenis, hargaList: [{ harga, keterangan: '' }], harga, keterangan: '', cabang: cabangId, isActive: true } } });
      }
      disimpan += 1;
    }
    if (ops.length) await ServicePrice.bulkWrite(ops);
    res.json({ success: true, data: { disimpan, dihapus } });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
};

// PUT /api/service-price/:id
exports.updateServicePrice = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const doc = await ServicePrice.findOne({ _id: req.params.id, ...cabangQ });
    if (!doc) return res.status(404).json({ success: false, message: 'Daftar harga service tidak ditemukan' });

    const fields = ['tipeHP', 'merek', 'jenisKerusakan', 'isActive'];
    fields.forEach(f => { if (req.body[f] !== undefined) doc[f] = req.body[f]; });

    // Hanya replace hargaList/legacy field jika client memang mengirim data harga baru
    const hasHargaInput = Array.isArray(req.body.hargaList) || req.body.harga !== undefined;
    if (hasHargaInput) {
      const hargaList = parseHargaList(req.body);
      if (hargaList.length === 0) {
        return res.status(400).json({ success: false, message: 'Minimal 1 harga wajib diisi' });
      }
      doc.hargaList  = hargaList;
      doc.harga      = hargaList[0].harga;
      doc.keterangan = hargaList[0].keterangan;
    } else if (req.body.keterangan !== undefined) {
      // Dukung client lama yang cuma update keterangan tanpa ubah harga
      doc.keterangan = req.body.keterangan;
    }

    await doc.save();
    res.json({ success: true, data: doc });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// DELETE /api/service-price/:id — soft delete (adminOnly di route)
exports.deleteServicePrice = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const doc = await ServicePrice.findOne({ _id: req.params.id, ...cabangQ });
    if (!doc) return res.status(404).json({ success: false, message: 'Daftar harga service tidak ditemukan' });
    doc.isActive = false;
    await doc.save();
    res.json({ success: true, message: 'Daftar harga service dinonaktifkan' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
