// 'YYYY-MM-DD' dari isian tanggal = jam 00.00 WIB hari itu. `new Date('2026-12-28')` sendiri
// berarti jam 07.00 WIB, sehingga penjualan sebelum jam 7 pagi tidak ikut terhitung.
const awalHari = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00+07:00`) : new Date(v));

module.exports = { awalHari };
