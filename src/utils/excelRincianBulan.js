// Berkas Excel rincian satu bulan untuk Owner. Isinya dari data yang sama dengan layar Laporan Bulanan.
const ExcelJS = require('exceljs');

const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const JENIS = { fisik: 'Fisik', digital: 'Digital', jasa: 'Jasa' };
const BAYAR = { cash: 'Tunai', qris: 'QRIS', transfer: 'Transfer Bank', hutang: 'Hutang' };
const KATEGORI = { ewallet: 'E-Wallet' };
const rapikan = (k) => KATEGORI[k] || String(k || 'Lainnya').replace(/_/g, ' ').replace(/(^| )./g, h => h.toUpperCase());

const W = {
  magenta: 'FF8B1A6B', mudaPink: 'FFFCE7F3', belang: 'FFFDF7FB', garis: 'FFF0D3E4', putih: 'FFFFFFFF',
  teks: 'FF1E293B', redup: 'FF64748B', hijau: 'FF047857', merah: 'FFDC2626', biru: 'FF2563EB',
  ungu: 'FF7C3AED', oranye: 'FFD97706',
};
const WARNA_JENIS = { fisik: W.biru, digital: W.ungu, jasa: W.oranye };
const RP = '"Rp "#,##0;[Red]-"Rp "#,##0;"Rp "0';
const RP_BIASA = '"Rp "#,##0;-"Rp "#,##0;"Rp "0';
const ANGKA = '#,##0';
const PERSEN = '0.0%';

const isi = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const huruf = (x = {}) => ({ name: 'Calibri', size: 11, color: { argb: W.teks }, ...x });
const garisBawah = { bottom: { style: 'thin', color: { argb: W.garis } } };

// Lembar baru dengan pita judul. Isi mulai dari kolom B; kolom A hanya jarak tepi.
function lembar(wb, nama, warna, lebar, judul, anak) {
  const ws = wb.addWorksheet(nama, {
    properties: { tabColor: { argb: warna } },
    views: [{ showGridLines: false, state: 'frozen', ySplit: 3 }],
    pageSetup: {
      paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.3, footer: 0.3 },
    },
    headerFooter: { oddFooter: '&L&8KonterA&R&8Halaman &P dari &N' },
  });
  ws.columns = [{ width: 2 }, ...lebar.map(width => ({ width }))];
  const akhir = lebar.length + 1;
  ws.mergeCells(1, 2, 1, akhir);
  ws.mergeCells(2, 2, 2, akhir);
  for (const r of [1, 2]) for (let c = 1; c <= akhir; c++) ws.getCell(r, c).fill = isi(W.magenta);
  Object.assign(ws.getCell('B1'), { value: judul, font: huruf({ size: 18, bold: true, color: { argb: W.putih } }), alignment: { vertical: 'bottom' } });
  Object.assign(ws.getCell('B2'), { value: anak, font: huruf({ color: { argb: W.mudaPink } }), alignment: { vertical: 'top' } });
  ws.getRow(1).height = 32;
  ws.getRow(2).height = 22;
  ws.getRow(3).height = 8;
  return ws;
}

// Tabel berjudul. kolom: { judul, kunci, format, jumlah, batang, rata, tebal }. Mengembalikan baris kosong berikutnya.
function tabel(ws, mulai, { judul, kolom, baris, catatan, warna = W.magenta, total = true }) {
  let r = mulai;
  Object.assign(ws.getCell(r, 2), { value: judul, font: huruf({ size: 13, bold: true, color: { argb: warna } }), alignment: { vertical: 'middle' } });
  ws.getRow(r).height = 26;
  r++;
  if (catatan) {
    ws.mergeCells(r, 2, r, kolom.length + 1);
    Object.assign(ws.getCell(r, 2), { value: catatan, font: huruf({ size: 10, color: { argb: W.redup } }), alignment: { wrapText: true, vertical: 'top' } });
    ws.getRow(r).height = 28;
    r++;
  }
  const rata = (k, i) => ({ horizontal: k.rata || (i === 0 ? 'left' : 'right'), vertical: 'middle', wrapText: i === 0, indent: i === 0 ? 1 : 0 });
  kolom.forEach((k, i) => Object.assign(ws.getCell(r, i + 2), {
    value: k.judul, font: huruf({ bold: true, color: { argb: W.putih } }), fill: isi(warna), alignment: rata(k, i),
  }));
  ws.getRow(r).height = 22;
  const awal = ++r;
  if (!baris.length) {
    ws.mergeCells(r, 2, r, kolom.length + 1);
    Object.assign(ws.getCell(r, 2), { value: 'Belum ada data di bulan ini', font: huruf({ italic: true, color: { argb: W.redup } }), alignment: { horizontal: 'center' } });
    return r + 2;
  }
  for (const b of baris) {
    kolom.forEach((k, i) => Object.assign(ws.getCell(r, i + 2), {
      value: b[k.kunci] ?? null, font: huruf({ bold: !!k.tebal }), alignment: rata(k, i), border: garisBawah,
      ...(k.format && { numFmt: k.format }), ...((r - awal) % 2 && { fill: isi(W.belang) }),
    }));
    // Nama panjang turun ke baris kedua, jadi tinggi barisnya ikut.
    const muat = (ws.getColumn(2).width || 30) - 3;
    ws.getRow(r).height = 19 * Math.min(3, Math.ceil(String(b[kolom[0].kunci] ?? '').length / muat) || 1);
    r++;
  }
  kolom.forEach((k, i) => {
    if (!k.batang) return;
    const h = ws.getColumn(i + 2).letter;
    ws.addConditionalFormatting({ ref: `${h}${awal}:${h}${r - 1}`, rules: [{
      type: 'dataBar', priority: 1, gradient: false, minLength: 0, maxLength: 100, color: { argb: 'FFF3B6D6' },
      cfvo: [{ type: 'num', value: 0 }, { type: 'num', value: 1 }],
    }] });
  });
  if (total) {
    kolom.forEach((k, i) => {
      const c = ws.getCell(r, i + 2), h = ws.getColumn(i + 2).letter;
      const jumlah = k.jumlah && { formula: `SUM(${h}${awal}:${h}${r - 1})`, result: baris.reduce((t, b) => t + (b[k.kunci] || 0), 0) };
      Object.assign(c, {
        value: i === 0 ? 'Total' : jumlah || null, font: huruf({ bold: true }), fill: isi(W.mudaPink), alignment: rata(k, i),
        border: { top: { style: 'medium', color: { argb: warna } } }, ...(k.format && { numFmt: k.format }),
      });
    });
    ws.getRow(r).height = 22;
    r++;
  }
  return r + 1;
}

const KOLOM_JUAL = (nama, satuan = 'Terjual', uang = 'Omset') => [
  { judul: nama, kunci: 'nama', tebal: true },
  { judul: satuan, kunci: 'qty', format: ANGKA, jumlah: true },
  { judul: uang, kunci: 'omset', format: RP, jumlah: true },
  { judul: 'Laba', kunci: 'laba', format: RP, jumlah: true },
  { judul: 'Bagian', kunci: 'bagian', format: PERSEN, batang: true, jumlah: true },
];
const LEBAR = [34, 12, 20, 20, 16];
const denganBagian = (baris, kunci = 'omset') => {
  const semua = baris.reduce((t, b) => t + (b[kunci] || 0), 0);
  return baris.map(b => ({ ...b, bagian: semua ? (b[kunci] || 0) / semua : 0 }));
};

function kartu(ws, r, kotak) {
  kotak.forEach(({ dari, sampai, label, nilai, warna }) => {
    for (const [baris, v, font] of [
      [r, label, huruf({ size: 10, color: { argb: W.redup } })],
      [r + 1, nilai, huruf({ size: 15, bold: true, color: { argb: warna } })],
    ]) {
      if (sampai > dari) ws.mergeCells(baris, dari, baris, sampai);
      for (let c = dari; c <= sampai; c++) ws.getCell(baris, c).fill = isi(W.mudaPink);
      Object.assign(ws.getCell(baris, dari), { value: v, font, numFmt: RP_BIASA, alignment: { horizontal: 'left', vertical: 'middle', indent: 1 } });
      ws.getCell(baris, dari).border = { left: { style: 'thick', color: { argb: warna } } };
    }
  });
  ws.getRow(r).height = 20;
  ws.getRow(r + 1).height = 26;
}

// data: isi getMonthlyDetail. Mengembalikan buffer .xlsx.
async function excelRincianBulan(data, cabang) {
  const { year, month, ringkasan: k } = data;
  const periode = `${BULAN[month - 1]} ${year}`;
  const dibuat = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const anak = `${cabang}  |  Dibuat ${dibuat} WIB`;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'KonterA';
  wb.created = new Date();

  const jenis = [...Object.keys(JENIS).map(j => data.rincianJenis.find(x => x.jenis === j) || { jenis: j, omset: 0, laba: 0, qty: 0, kategori: [], operator: [], layanan: [] }),
    ...data.rincianJenis.filter(x => !JENIS[x.jenis])];
  const namaJenis = (j) => JENIS[j] || 'Lainnya';

  // ── Ringkasan
  const ws = lembar(wb, 'Ringkasan', W.magenta, LEBAR, `Laporan ${periode}`, anak);
  const warnaLaba = (v) => (v < 0 ? W.merah : W.hijau);
  kartu(ws, 4, [
    { dari: 2, sampai: 3, label: 'Omset', nilai: k.omset, warna: W.biru },
    { dari: 4, sampai: 6, label: 'Laba bersih', nilai: k.labaBersih, warna: warnaLaba(k.labaBersih) },
  ]);
  ws.getRow(6).height = 8;
  kartu(ws, 7, [
    { dari: 2, sampai: 3, label: 'Laba kotor', nilai: k.labaKotor, warna: warnaLaba(k.labaKotor) },
    { dari: 4, sampai: 6, label: 'Pengeluaran', nilai: k.pengeluaran, warna: W.oranye },
  ]);
  const cashback = Math.round(k.labaBersih - k.labaKotor + k.pengeluaran);
  const ramai = data.harian.reduce((a, b) => (b.omset > (a?.omset || 0) ? b : a), null);
  const keterangan = [
    `${k.jumlahTx.toLocaleString('id-ID')} transaksi`,
    ramai && `hari paling ramai tanggal ${ramai.hari}`,
    `laba bersih = laba kotor dikurangi pengeluaran${cashback ? ', ditambah cashback / fee' : ''}`,
  ].filter(Boolean).join('  |  ');
  ws.mergeCells('B9:F9');
  Object.assign(ws.getCell('B9'), { value: keterangan, font: huruf({ size: 10, color: { argb: W.redup } }), alignment: { vertical: 'middle' } });
  ws.getRow(9).height = 24;

  const potongan = Math.round(jenis.reduce((t, j) => t + j.omset, 0) - k.omset);
  let r = tabel(ws, 11, {
    judul: 'Jenis penjualan', kolom: KOLOM_JUAL('Jenis'),
    baris: denganBagian(jenis.map(j => ({ ...j, nama: namaJenis(j.jenis) }))),
    ...(potongan > 0 && { catatan: `Angka per jenis belum dikurangi potongan harga Rp ${potongan.toLocaleString('id-ID')}. Omset dan laba di atas sudah dikurangi.` }),
  });
  r = tabel(ws, r, {
    judul: 'Cara bayar',
    kolom: [
      { judul: 'Cara bayar', kunci: 'nama', tebal: true },
      { judul: 'Transaksi', kunci: 'jumlahTx', format: ANGKA },
      { judul: 'Nilai', kunci: 'total', format: RP, jumlah: true },
      { judul: 'Bagian', kunci: 'bagian', format: PERSEN, batang: true, jumlah: true },
    ],
    baris: denganBagian(data.byPayment.map(p => ({ ...p, nama: BAYAR[p._id] || rapikan(p._id) })), 'total'),
  });
  const kolomUang = [
    { judul: 'Kategori', kunci: 'nama', tebal: true },
    { judul: 'Catatan', kunci: 'count', format: ANGKA, jumlah: true },
    { judul: 'Nilai', kunci: 'total', format: RP, jumlah: true },
  ];
  const uang = (type, stok) => data.keuangan.filter(f => f.type === type && (f.category === 'Pembelian Stok') === stok).map(f => ({ ...f, nama: f.category || 'Lainnya' }));
  const beli = uang('pengeluaran', true).reduce((t, f) => t + f.total, 0);
  r = tabel(ws, r, {
    judul: 'Pengeluaran', kolom: kolomUang, baris: uang('pengeluaran', false),
    ...(beli > 0 && { catatan: `Pembelian stok Rp ${beli.toLocaleString('id-ID')} tidak dimasukkan karena sudah dihitung sebagai modal barang.` }),
  });
  const masuk = [...uang('pemasukan', false), ...uang('pemasukan', true)];
  if (masuk.length) tabel(ws, r, { judul: 'Pemasukan lain', kolom: kolomUang, baris: masuk });

  // ── Satu lembar per jenis
  for (const j of jenis.filter(x => x.kategori.length)) {
    const warna = WARNA_JENIS[j.jenis] || W.redup, nama = namaJenis(j.jenis);
    const s = lembar(wb, nama, warna, LEBAR, `Penjualan ${nama}`, `${periode}  |  ${cabang}`);
    let b = 4;
    if (j.jenis === 'jasa') {
      tabel(s, b, { judul: 'Per jenis jasa', warna, kolom: KOLOM_JUAL('Jasa', 'Jumlah', 'Pendapatan'), baris: denganBagian(j.layanan) });
      continue;
    }
    if (j.operator.some(o => o.nama !== null)) {
      b = tabel(s, b, { judul: 'Per operator', warna, kolom: KOLOM_JUAL('Operator'), baris: denganBagian(j.operator.map(o => ({ ...o, nama: o.nama ?? 'Tanpa operator' }))) });
    }
    tabel(s, b, { judul: 'Per kategori', warna, kolom: KOLOM_JUAL('Kategori'), baris: denganBagian(j.kategori.map(o => ({ ...o, nama: rapikan(o.nama) }))) });
  }

  // ── Per hari
  const wh = lembar(wb, 'Per Hari', W.hijau, LEBAR, 'Penjualan per Hari', `${periode}  |  ${cabang}`);
  tabel(wh, 4, {
    judul: 'Omset dan laba tiap hari', warna: W.hijau,
    kolom: [
      { judul: 'Tanggal', kunci: 'nama' },
      { judul: 'Transaksi', kunci: 'jumlahTx', format: ANGKA, jumlah: true },
      { judul: 'Omset', kunci: 'omset', format: RP, jumlah: true },
      { judul: 'Laba kotor', kunci: 'laba', format: RP, jumlah: true },
      { judul: 'Bagian', kunci: 'bagian', format: PERSEN, jumlah: true },
    ],
    baris: denganBagian(data.harian.map(h => ({ ...h, nama: `${HARI[new Date(year, month - 1, h.hari).getDay()]}, ${h.hari} ${BULAN[month - 1]}` }))),
  });

  // ── Produk teratas
  const wp = lembar(wb, 'Produk Teratas', W.oranye, LEBAR.slice(0, 4), 'Produk dengan Omset Terbesar', `${periode}  |  ${cabang}`);
  tabel(wp, 4, {
    judul: '10 produk teratas', warna: W.oranye, total: false, kolom: KOLOM_JUAL('Produk').slice(0, 4),
    baris: data.topProduk.map((p, i) => ({ ...p, nama: `${i + 1}. ${p._id}` })),
  });

  return wb.xlsx.writeBuffer();
}

module.exports = { excelRincianBulan };
