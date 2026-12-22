/**
 * Kelola akun superadmin langsung dari server (butuh akses SSH + .env).
 *
 *   node scripts/superadmin.js list               → daftar superadmin
 *   node scripts/superadmin.js reset <username>   → ganti password superadmin
 *   node scripts/superadmin.js create <username>  → buat superadmin baru
 *
 * Password diketik saat diminta dan tidak ditampilkan di layar.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const readline = require('readline');
const mongoose = require('mongoose');
const User = require('../src/models/User');

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
    rl._writeToOutput = () => {}; // jangan tampilkan ketikan password
  });
}

async function askNewPassword() {
  const pw = await askHidden('Password baru (tidak terlihat): ');
  if (pw.length < 6) throw new Error('Password minimal 6 karakter');
  if (await askHidden('Ulangi password baru: ') !== pw) throw new Error('Password tidak sama');
  return pw;
}

async function main() {
  const [cmd, username] = process.argv.slice(2);
  if (!['list', 'reset', 'create'].includes(cmd) || (cmd !== 'list' && !username)) {
    console.log('Pakai: node scripts/superadmin.js list | reset <username> | create <username>');
    return;
  }
  await mongoose.connect(process.env.MONGODB_URI);

  if (cmd === 'list') {
    const users = await User.find({ role: 'superadmin' }).sort('createdAt');
    console.log(`Jumlah superadmin: ${users.length}`);
    users.forEach(u => console.log(
      `- ${u.username} | ${u.name} | ${u.isActive ? 'aktif' : 'nonaktif'}` +
      ` | dibuat ${u.createdAt?.toISOString() || '-'} | login terakhir ${u.lastLogin?.toISOString() || '-'}`
    ));
    return;
  }

  const user = await User.findOne({ username });
  if (cmd === 'reset') {
    if (!user || user.role !== 'superadmin') throw new Error(`Superadmin "${username}" tidak ditemukan`);
    user.password = await askNewPassword();
    await user.save({ validateBeforeSave: false });
    console.log(`Password superadmin "${username}" berhasil diganti`);
  } else {
    if (user) throw new Error(`Username "${username}" sudah digunakan`);
    await User.create({ name: username, username, password: await askNewPassword(), role: 'superadmin' });
    console.log(`Superadmin "${username}" berhasil dibuat`);
  }
}

main()
  .catch(err => { console.error('Gagal:', err.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
