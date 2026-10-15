# Thela's Cafe - Backend API

REST API untuk aplikasi pemesanan Thela's Cafe. Dibuat dengan Node.js, Express, dan PostgreSQL.

## Fitur

- Login staf (username + PIN) dengan bcrypt dan JWT 8 jam. Akun dikunci 15 menit setelah 5 kali salah.
- Manajemen staf (khusus admin).
- API pesanan, stok, retur, kategori, promo, dan testimoni.
- Skema database 14 tabel + view `v_customer_summary`, beserta ERD.
- Menu publik dari database: `GET /api/products` (71 produk beserta varian harga).
- Laporan khusus admin: penjualan harian, produk terlaris, pendapatan per metode bayar (`/api/reports/daily-sales`, `/top-products`, `/payment-methods`, filter `?from=YYYY-MM-DD&to=YYYY-MM-DD`).

## Aturan bisnis utama

- Harga dihitung server dari database, bukan dari klien.
- Biaya layanan 5% (dibulatkan dengan Math.round).
- Stok dikurangi di dalam transaksi. Pesanan ditolak bila stok kurang.
- Pesanan dibatalkan sebelum bayar: stok dikembalikan.
- Item pesanan lunas tidak bisa diubah. Pesanan lunas atau diretur tidak bisa dihapus.
- Pelanggan tidak bisa membuat pesanan berstatus Lunas.
- Kode pesanan acak berformat `THELA-XXXXXX`.
- Hanya admin: kategori, promo, testimoni, staf, hapus pesanan. Staf (kasir/admin): pesanan, stok, retur.

## Prasyarat

- Node.js (LTS) dan npm
- PostgreSQL (dikembangkan dengan versi 18) dan pgAdmin

## Cara menjalankan

1. Buat database kosong bernama `thelas_cafe`.
2. Di Query Tool database tersebut, jalankan berurutan, masing-masing sekali: `db/schema.sql`, lalu `db/002_staff_security.sql`, lalu `db/seed.sql`. Hasilnya 14 tabel, 71 produk, 8 kategori, 96 varian, stok awal 15 per produk.
3. Jalankan `npm install`.
4. Salin `.env.example` menjadi `.env`, lalu isi `DATABASE_URL` (contoh: `postgresql://USER:PASSWORD@127.0.0.1:5432/thelas_cafe`) dan `JWT_SECRET` (teks acak panjang). File `.env` berisi rahasia dan tidak disertakan di repo.
5. Jalankan `npm run create-admin` dua kali: satu untuk role `admin`, satu untuk role `kasir`, dengan PIN 6-8 digit yang berbeda (bukan 1234 atau 8888).
6. Jalankan `npm run dev`.
7. Buka `http://localhost:3001/api/health`. Hasil yang benar: `{"status":"ok"}`.

## Struktur folder

- `db/`: schema.sql, 002_staff_security.sql, seed.sql, ERD.md
- `scripts/`: create-admin.js
- `src/server.js`: titik masuk Express
- `src/db.js`: koneksi PostgreSQL
- `src/middleware/`: autentikasi dan otorisasi peran
- `src/routes/`: auth, staff, orders, stocks, returns, categories, products, promos, testimonials, reports
- `src/util.js`: fungsi bantu

## Dokumentasi database

Diagram ERD dan penjelasan tabel ada di `db/ERD.md`.

## Frontend

Repo terpisah: `thelas-cafe-app` (React + TypeScript + Vite). Jalankan setelah backend aktif di port 3001.