const backup = require('../utils/backupOtomatis');
const { catatAktivitas } = require('../utils/aktivitas');

exports.status = (req, res) => {
  try { res.json({ success: true, data: backup.status() }); }
  catch (err) { console.error('[backup] status:', err.message); res.status(500).json({ success: false, message: 'Status backup tidak bisa dibaca' }); }
};

// Mengulang backup yang gagal. Berjalan di belakang; layar memantau lewat status.
exports.cobaLagi = (req, res) => {
  const s = backup.status();
  if (!s.aktif) return res.status(400).json({ success: false, message: 'Backup otomatis belum aktif di server ini' });
  if (s.sedangJalan) return res.status(409).json({ success: false, message: 'Backup sedang berjalan' });
  if (s.hari[0]?.status !== 'gagal') return res.status(400).json({ success: false, message: 'Backup terakhir sudah berhasil' });
  backup.jalankanBackup().catch(err => console.error('[backup] gagal:', err.message));
  res.status(202).json({ success: true, message: 'Backup dicoba lagi' });
};

exports.unduh = (req, res) => {
  const lokasi = backup.lokasiFile(req.params.tanggal);
  if (!lokasi) return res.status(404).json({ success: false, message: 'File backup tidak ada' });
  res.setHeader('Cache-Control', 'no-store');
  res.download(lokasi, backup.namaFile(req.params.tanggal), err => {
    if (!err) { catatAktivitas(req.user, `Backup ${req.params.tanggal} diunduh`); try { backup.catatUnduhan(); } catch (e) { console.error('[backup] catat unduhan:', e.message); } }
    else if (!res.headersSent) res.status(500).json({ success: false, message: 'File backup gagal dikirim' });
  });
};
