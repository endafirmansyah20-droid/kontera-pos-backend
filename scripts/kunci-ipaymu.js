// Menyimpan kunci iPaymu di server, di luar repo. Dijalankan pemilik di terminal:
//   node scripts/kunci-ipaymu.js            → bertanya VA, API Key, dan siapa yang ditawari QRIS
//   node scripts/kunci-ipaymu.js semua      → kunci tetap, QRIS dibuka untuk semua owner
//   node scripts/kunci-ipaymu.js mati       → kunci tetap, QRIS ditutup untuk semua owner
//   node scripts/kunci-ipaymu.js sandbox    → kunci percobaan sandbox.ipaymu.com, hanya untuk komputer lokal
//                                             (disimpan di berkas lain: ipaymu-sandbox.json)
// Tidak perlu menyalakan ulang server. Tidak menyentuh database.
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const readline = require('readline');

const SANDBOX = process.argv[2] === 'sandbox';
const LOKASI = process.env.IPAYMU_KUNCI || path.join(os.homedir(), 'kunci-kontera', SANDBOX ? 'ipaymu-sandbox.json' : 'ipaymu.json');

const berhenti = (teks) => { console.error(`BERHENTI: ${teks}. Tidak ada yang diubah.`); process.exit(1); };
function simpan(isi) {
  fs.mkdirSync(path.dirname(LOKASI), { recursive: true, mode: 0o700 });
  fs.writeFileSync(`${LOKASI}.baru`, JSON.stringify(isi), { mode: 0o600 });
  fs.renameSync(`${LOKASI}.baru`, LOKASI);
}

async function tanya() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const tulis = rl._writeToOutput.bind(rl);
  let rahasia = false;
  rl._writeToOutput = (t) => { if (!rahasia) tulis(t); };
  rl.on('SIGINT', () => { process.stdout.write('\n'); berhenti('dibatalkan'); });
  const baris = rl[Symbol.asyncIterator]();
  const satu = async (teks, sembunyi) => {
    process.stdout.write(teks);
    rahasia = !!sembunyi;
    const { value, done } = await baris.next();
    if (rahasia) process.stdout.write('\n');
    rahasia = false;
    if (done) berhenti('isian belum lengkap');
    return value.trim();
  };
  const va = await satu(`Nomor VA iPaymu${SANDBOX ? ' SANDBOX' : ''}: `);
  const apiKey = await satu(`API Key iPaymu${SANDBOX ? ' SANDBOX' : ''} (tidak akan terlihat, tempel lalu Enter): `, true);
  const untuk = await satu('Username owner untuk percobaan: ');
  rl.close();
  return { va, apiKey, untuk };
}

(async () => {
  const perintah = process.argv[2];
  if (perintah === 'semua' || perintah === 'mati') {
    let lama;
    try { lama = JSON.parse(fs.readFileSync(LOKASI, 'utf8')); } catch { berhenti('kunci iPaymu belum disimpan'); }
    simpan({ ...lama, untuk: perintah === 'semua' ? 'semua' : [] });
    return console.log(perintah === 'semua' ? 'SELESAI: QRIS dibuka untuk semua owner.' : 'SELESAI: QRIS ditutup untuk semua owner.');
  }
  if (perintah && !SANDBOX) berhenti('perintah tidak dikenal');
  const { va, apiKey, untuk } = await tanya();
  if (!/^\d{8,20}$/.test(va)) berhenti('nomor VA harus angka saja');
  if (apiKey.length < 20 || /\s/.test(apiKey)) berhenti('API Key kosong atau tidak lengkap');
  if (!untuk || untuk === 'semua') berhenti('isi satu username untuk percobaan');
  simpan({ va, apiKey, production: !SANDBOX, untuk: [untuk] });
  console.log(`SELESAI: kunci ${SANDBOX ? 'sandbox ' : ''}tersimpan (API Key ${apiKey.length} huruf). QRIS hanya terlihat oleh "${untuk}".`);
})();
