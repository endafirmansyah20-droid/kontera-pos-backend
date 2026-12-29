const Cabang = require('../models/Cabang');
const KasSummary = require('../models/KasSummary');
const PengaturanFitur = require('../models/PengaturanFitur');
const { Settings } = require('../models/index');
const F = require('../utils/fitur');

async function susun(ownerId) {
  const cabangs = await Cabang.find({ owner: ownerId }).select('nama isActive').sort('createdAt').lean();
  const ids = cabangs.map(c => c._id);
  const [aturan, poinLama, sisa, kas] = await Promise.all([
    PengaturanFitur.findOne({ owner: ownerId }).lean(), F.poinLamaCabang(ids), F.sisaPekerjaan(ids),
    KasSummary.find({ cabang: { $in: ids }, totalCashPlus: { $gt: 0 } }).select('cabang totalCashPlus').lean(),
  ]);
  return {
    aturan,
    data: {
      cabang: cabangs.map(c => ({ _id: c._id, nama: c.nama, isActive: c.isActive !== false })),
      fitur: Object.fromEntries(cabangs.map(c => [String(c._id), F.statusCabang(aturan, c._id, poinLama(c._id))])),
      izin: Object.fromEntries(Object.keys(F.IZIN_BAWAAN).map(r => [r, F.izinPeran(aturan, r)])),
      sisa: { ...sisa, plus: Object.fromEntries(kas.map(k => [String(k.cabang), k.totalCashPlus])) },
    },
  };
}
const gagal = (res, message, kode = 400) => res.status(kode).json({ success: false, message });
const simpan = (owner, ubah) => PengaturanFitur.updateOne({ owner }, ubah, { upsert: true });

exports.baca = async (req, res, next) => {
  try { res.json({ success: true, data: (await susun(req.user._id)).data }); } catch (err) { next(err); }
};

// body: { fitur, nyala, cabang } ; tanpa cabang = semua cabang
exports.saklar = async (req, res, next) => {
  try {
    const { fitur, nyala, cabang } = req.body;
    if (!F.FITUR.includes(fitur) || typeof nyala !== 'boolean') return gagal(res, 'Saklar tidak dikenal');
    const { aturan, data } = await susun(req.user._id);
    const ids = data.cabang.map(c => String(c._id));
    if (!ids.length) return gagal(res, 'Tambah cabang dulu');
    if (cabang && !ids.includes(String(cabang))) return gagal(res, 'Cabang bukan milik Anda', 403);
    const kena = cabang ? [String(cabang)] : ids;
    if (fitur === 'plus' && !nyala && kena.some(id => data.fitur[id].produk)) {
      return gagal(res, 'Matikan Closing produk dulu. Uang plus dipakai menutup stok yang minus.');
    }

    const nilai = Object.fromEntries(ids.map(id => [id, kena.includes(id) ? nyala : data.fitur[id][fitur]]));
    const sama = ids.every(id => nilai[id] === nilai[ids[0]]);
    // Nilai umum dipakai juga oleh cabang yang dibuat nanti. Yang bawaannya mati tetap mati di cabang baru.
    const umum = F.BAWAAN_MATI.includes(fitur) ? false : sama ? nilai[ids[0]] : (aturan?.fitur?.[fitur]?.nyala ?? true);
    const ubah = { [`fitur.${fitur}`]: { nyala: umum, kecuali: ids.filter(id => nilai[id] !== umum) } };

    if (fitur === 'absen') {
      const riwayat = [...(aturan?.riwayatAbsen || [])];
      const now = new Date();
      for (const id of kena) {
        if (data.fitur[id].absen === nyala) continue;
        const terbuka = riwayat.find(r => String(r.cabang) === id && !r.nyala);
        if (!nyala && !terbuka) riwayat.push({ cabang: id, mati: now, nyala: null });
        if (nyala && terbuka) terbuka.nyala = now;
      }
      ubah.riwayatAbsen = riwayat;
    }
    await simpan(req.user._id, { $set: ubah });
    res.json({ success: true, data: (await susun(req.user._id)).data });
  } catch (err) { next(err); }
};

// body: { peran, izin, nyala }
exports.izin = async (req, res, next) => {
  try {
    const { peran, izin, nyala } = req.body;
    const daftar = Object.prototype.hasOwnProperty.call(F.IZIN_BAWAAN, peran) ? Object.keys(F.IZIN_BAWAAN[peran]) : [];
    if (!daftar.includes(izin) || typeof nyala !== 'boolean') return gagal(res, 'Izin tidak dikenal');
    await simpan(req.user._id, { $set: { [`izin.${peran}.${izin}`]: nyala } });
    res.json({ success: true, data: (await susun(req.user._id)).data });
  } catch (err) { next(err); }
};

// ── Teks berjalan di kasir, disimpan di pengaturan tiap cabang ──
async function susunTeks(ownerId) {
  const cabang = await Cabang.find({ owner: ownerId, isActive: true }).select('nama').sort('nama').lean();
  const [punya, lama] = await Promise.all([
    Settings.find({ cabang: { $in: cabang.map(c => c._id) } }),
    Settings.findOne({ cabang: { $exists: false } }), // yang dibaca kasir selama cabangnya belum punya pengaturan sendiri
  ]);
  return cabang.map(c => {
    const s = punya.find(p => String(p.cabang) === String(c._id)) || lama || new Settings();
    const { enabled, speed, messages } = s.toObject().marqueeSettings;
    return { _id: c._id, nama: c.nama, teks: { enabled, speed, messages } };
  });
}

exports.bacaTeks = async (req, res, next) => {
  try { res.json({ success: true, data: await susunTeks(req.user._id) }); } catch (err) { next(err); }
};

// body: { enabled, speed, messages, cabang } ; tanpa cabang = semua cabang
exports.simpanTeks = async (req, res, next) => {
  try {
    const { enabled, speed, messages, cabang } = req.body;
    if (typeof enabled !== 'boolean' || !Number.isFinite(speed) || speed < 10 || speed > 100) return gagal(res, 'Pengaturan teks tidak valid');
    if (!Array.isArray(messages) || messages.some(m => typeof m !== 'string')) return gagal(res, 'Pesan tidak valid');
    const pesan = messages.map(m => m.trim()).filter(Boolean);
    if (enabled && !pesan.length) return gagal(res, 'Isi minimal satu pesan');
    if (pesan.length > 20 || pesan.some(m => m.length > 200)) return gagal(res, 'Paling banyak 20 pesan, masing-masing 200 huruf');

    const ids = (await Cabang.find({ owner: req.user._id, isActive: true }).select('_id').lean()).map(c => String(c._id));
    if (cabang && !ids.includes(String(cabang))) return gagal(res, 'Cabang bukan milik Anda', 403);
    for (const id of cabang ? [String(cabang)] : ids) {
      const marqueeSettings = { enabled, speed, messages: pesan };
      const r = await Settings.updateOne({ cabang: id }, { $set: { marqueeSettings } });
      if (r.matchedCount) continue;
      // Cabang ini masih memakai pengaturan bersama yang lama: salin dulu supaya nama toko dan struknya tidak berubah.
      const { _id, __v, createdAt, updatedAt, brankasAmount, ...salinan } = (await Settings.findOne({ cabang: { $exists: false } }).lean()) || {};
      await Settings.create({ ...salinan, cabang: id, marqueeSettings });
    }
    res.json({ success: true, data: await susunTeks(req.user._id) });
  } catch (err) { next(err); }
};
