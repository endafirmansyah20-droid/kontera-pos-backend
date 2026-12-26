// Membatasi percobaan login yang salah, disimpan di memori (hilang saat server restart;
// server hanya berjalan satu proses). Login yang berhasil menghapus hitungannya.
const JENDELA_MS   = 15 * 60 * 1000;
const MAKS_AKUN    = 10;    // salah berturut-turut untuk satu akun dari satu alamat
const MAKS_ALAMAT  = 100;   // salah dari satu alamat internet, akun apa pun
const MAKS_CATATAN = 20000;

const catatan = new Map(); // kunci -> { jumlah, sampai }

// Di server, nginx meneruskan permintaan dari 127.0.0.1 dan menaruh alamat asli di
// urutan terakhir X-Forwarded-For. Header dari sambungan langsung tidak dipercaya.
const alamatAsli = (req) => {
  const langsung = req.socket?.remoteAddress || '';
  if (!/^(::1|(::ffff:)?127\.)/.test(langsung)) return { ip: langsung, pasti: true };
  const terusan = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.headers['x-real-ip'];
  return terusan ? { ip: terusan, pasti: true } : { ip: 'lokal', pasti: false };
};

const ambil = (kunci) => {
  const c = catatan.get(kunci);
  if (c && c.sampai > Date.now()) return c;
  catatan.delete(kunci);
  return null;
};

const tambah = (kunci) => {
  const c = ambil(kunci) || { jumlah: 0, sampai: Date.now() + JENDELA_MS };
  c.jumlah++;
  catatan.set(kunci, c);
};

const bersihkan = () => {
  const kini = Date.now();
  for (const [k, c] of catatan) if (c.sampai <= kini) catatan.delete(k);
  for (const k of catatan.keys()) { if (catatan.size <= MAKS_CATATAN) break; catatan.delete(k); }
};
setInterval(bersihkan, 5 * 60 * 1000).unref();

// Membatasi semua permintaan (berhasil maupun gagal) dari satu alamat internet per 15 menit.
exports.batasPermintaan = (jenis, maks) => (req, res, next) => {
  const { ip, pasti } = alamatAsli(req);
  if (!pasti) return next();
  const kunci = `${jenis}|${ip}`;
  if ((ambil(kunci)?.jumlah || 0) >= maks) {
    return res.status(429).json({ success: false, message: 'Terlalu banyak permintaan. Coba lagi 15 menit lagi.' });
  }
  if (catatan.size > MAKS_CATATAN) bersihkan();
  tambah(kunci);
  next();
};

// Middleware route login. Percobaan dihitung SEBELUM password diperiksa, supaya
// banyak permintaan bersamaan tidak lolos dari batas.
exports.batasLogin = (jenis) => (req, res, next) => {
  const { ip, pasti } = alamatAsli(req);
  const nama = String(req.body?.username ?? '').toLowerCase().trim().slice(0, 100);
  const kunciAkun = `${jenis}|${ip}|${nama}`;
  // Tanpa alamat yang pasti, semua orang terlihat sama: batas per alamat dilewati
  // supaya satu orang tidak bisa mengunci semua toko.
  const batas = [[kunciAkun, MAKS_AKUN], ...(pasti ? [[`${jenis}|${ip}`, MAKS_ALAMAT]] : [])];

  const penuh = batas.map(([k, maks]) => { const c = ambil(k); return c && c.jumlah >= maks ? c : null; }).find(Boolean);
  if (penuh) {
    const detik = Math.ceil((penuh.sampai - Date.now()) / 1000);
    res.set('Retry-After', String(detik));
    return res.status(429).json({
      success: false,
      message: `Terlalu banyak percobaan login yang salah. Coba lagi ${Math.ceil(detik / 60)} menit lagi.`,
    });
  }

  if (catatan.size > MAKS_CATATAN) bersihkan();
  batas.forEach(([k]) => tambah(k));
  res.on('finish', () => {
    if (res.statusCode === 401) return;           // salah: tetap dihitung
    if (res.statusCode < 300) catatan.delete(kunciAkun);
    batas.forEach(([k]) => { const c = catatan.get(k); if (c && --c.jumlah <= 0) catatan.delete(k); });
  });
  next();
};
