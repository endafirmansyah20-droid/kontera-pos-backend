// Daftar awal Katalog Servis. Dimasukkan sekali lewat tombol "Isi daftar awal"
// di menu superadmin, selanjutnya diubah dari menu itu, bukan dari file ini.
exports.TIPE = {
  OPPO: ['A3s', 'A5s', 'A5 2020', 'A9 2020', 'A11k', 'A12', 'A15', 'A16', 'A16e', 'A16k', 'A17', 'A17k', 'A18', 'A31', 'A37', 'A38', 'A53', 'A54', 'A57', 'A58', 'A60', 'A71', 'A74', 'A76', 'A77s', 'A78', 'A83', 'A92', 'F1s', 'F5', 'F7', 'F9', 'F11', 'Reno 4', 'Reno 5', 'Reno 6', 'Reno 7', 'Reno 8', 'Reno 8T', 'Reno 10', 'Reno 11', 'Reno 12'],
  Samsung: ['A02', 'A02s', 'A03', 'A03 Core', 'A03s', 'A04', 'A04e', 'A04s', 'A05', 'A05s', 'A06', 'A10', 'A10s', 'A11', 'A12', 'A13', 'A14', 'A15', 'A20', 'A20s', 'A21s', 'A22', 'A23', 'A24', 'A25', 'A30', 'A30s', 'A31', 'A32', 'A33', 'A34', 'A35', 'A50', 'A50s', 'A51', 'A52', 'A52s', 'A53', 'A54', 'A55', 'A71', 'A72', 'A73', 'J2 Prime', 'J5 Prime', 'J7 Prime', 'M12', 'M14', 'M15', 'S20 FE', 'S21', 'S21 FE', 'S22', 'S23', 'S24'],
  Xiaomi: ['Redmi 5A', 'Redmi 6A', 'Redmi 7A', 'Redmi 8', 'Redmi 8A', 'Redmi 9', 'Redmi 9A', 'Redmi 9C', 'Redmi 9T', 'Redmi 10', 'Redmi 10A', 'Redmi 10C', 'Redmi 12', 'Redmi 12C', 'Redmi 13', 'Redmi 13C', 'Redmi 14C', 'Redmi A1', 'Redmi A2', 'Redmi A3', 'Redmi Note 5', 'Redmi Note 7', 'Redmi Note 8', 'Redmi Note 8 Pro', 'Redmi Note 9', 'Redmi Note 9 Pro', 'Redmi Note 10', 'Redmi Note 10 Pro', 'Redmi Note 10S', 'Redmi Note 11', 'Redmi Note 11 Pro', 'Redmi Note 12', 'Redmi Note 12 Pro', 'Redmi Note 13', 'Redmi Note 13 Pro', 'Poco C40', 'Poco C65', 'Poco F3', 'Poco F5', 'Poco M3', 'Poco M4 Pro', 'Poco M5', 'Poco M6 Pro', 'Poco X3 NFC', 'Poco X3 Pro', 'Poco X5', 'Poco X6'],
  vivo: ['Y01', 'Y02', 'Y02s', 'Y03', 'Y12', 'Y12s', 'Y15', 'Y15s', 'Y16', 'Y17', 'Y17s', 'Y18', 'Y20', 'Y20s', 'Y21', 'Y21s', 'Y22', 'Y27', 'Y28', 'Y30', 'Y33s', 'Y35', 'Y36', 'Y50', 'Y53s', 'Y81', 'Y91', 'Y91C', 'Y93', 'Y95', 'Y100', 'V5', 'V7', 'V9', 'V11 Pro', 'V15', 'V20', 'V21', 'V23', 'V23e', 'V25', 'V27', 'V29', 'V30', 'S1', 'S1 Pro'],
  Realme: ['2', '3', '5', '5i', '5 Pro', '6', '7', '7i', '8', '8i', '9', '9i', '10', '11', '12', 'C1', 'C2', 'C3', 'C11', 'C12', 'C15', 'C17', 'C20', 'C21', 'C21Y', 'C25', 'C25s', 'C25Y', 'C30', 'C31', 'C33', 'C35', 'C51', 'C53', 'C55', 'C61', 'C63', 'C65', 'C67', 'Narzo 20', 'Narzo 30A', 'Narzo 50', 'Narzo 50A', 'Note 50'],
  Infinix: ['Smart 5', 'Smart 6', 'Smart 7', 'Smart 8', 'Smart 9', 'Hot 8', 'Hot 9', 'Hot 9 Play', 'Hot 10', 'Hot 10 Play', 'Hot 10s', 'Hot 11', 'Hot 11 Play', 'Hot 12', 'Hot 12 Play', 'Hot 20', 'Hot 20i', 'Hot 30', 'Hot 30i', 'Hot 40', 'Hot 40i', 'Hot 40 Pro', 'Hot 50', 'Hot 50i', 'Note 10', 'Note 11', 'Note 12', 'Note 30', 'Note 30 Pro', 'Note 40', 'Note 40 Pro', 'Zero 30', 'GT 10 Pro', 'GT 20 Pro'],
  iPhone: ['6', '6s', '7', '7 Plus', '8', '8 Plus', 'X', 'XR', 'XS', 'XS Max', '11', '11 Pro', '11 Pro Max', '12', '12 mini', '12 Pro', '12 Pro Max', '13', '13 mini', '13 Pro', '13 Pro Max', '14', '14 Plus', '14 Pro', '14 Pro Max', '15', '15 Plus', '15 Pro', '15 Pro Max', '16', '16 Plus', '16 Pro', '16 Pro Max', 'SE 2020', 'SE 2022'],
  Tecno: ['Spark 7', 'Spark 8C', 'Spark 10', 'Spark 10C', 'Spark 10 Pro', 'Spark 20', 'Spark 20C', 'Spark 20 Pro', 'Spark Go 2023', 'Spark Go 2024', 'Pop 7', 'Pop 8', 'Pova 3', 'Pova 5', 'Pova 6', 'Camon 20', 'Camon 30'],
  itel: ['A26', 'A49', 'A60', 'A60s', 'A70', 'P40', 'P55', 'S23', 'S24', 'Vision 1 Pro'],
};

exports.KERUSAKAN = [
  'Ganti LCD', 'Ganti baterai', 'Ganti konektor charger', 'Ganti fleksibel power volume',
  'Ganti speaker', 'Ganti mikrofon', 'Ganti kamera belakang', 'Ganti kamera depan',
  'Ganti backdoor', 'Ganti tulang', 'Ganti kaca kamera', 'Ganti slot SIM',
  'Mati total', 'Masalah sinyal', 'Kena air', 'Instal ulang',
];
