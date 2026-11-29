import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { query } from '../db.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import { HttpError, bad, str, wrap } from '../util.js';

const router = Router();
const COLS = 'id, customer_name, comment, rating, is_visible, created_at, updated_at';
const dto = (r) => ({
  id: String(r.id),
  customerName: r.customer_name,
  comment: r.comment,
  rating: r.rating,
  status: r.is_visible ? 'Tampilkan' : 'Sembunyikan',
  isApproved: r.is_visible,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

// Pengunjung hanya melihat yang ditampilkan. Staf melihat semuanya.
router.get(
  '/',
  optionalAuth,
  wrap(async (req, res) => {
    const where = req.user ? '' : 'WHERE is_visible';
    const { rows } = await query(`SELECT ${COLS} FROM testimonials ${where} ORDER BY created_at DESC LIMIT 200`);
    res.json(rows.map(dto));
  })
);

const parseRating = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 5) throw bad('Rating harus 1 sampai 5');
  return n;
};

router.post(
  '/',
  requireAuth('admin'),
  wrap(async (req, res) => {
    const b = req.body ?? {};
    const name = str(b.customerName, 100);
    const comment = str(b.comment, 500);
    if (!name || !comment) throw bad('Nama dan komentar wajib diisi');
    const visible = b.status !== 'Sembunyikan';
    const { rows } = await query(
      `INSERT INTO testimonials (customer_name, comment, rating, is_visible)
       VALUES ($1,$2,$3,$4) RETURNING ${COLS}`,
      [name, comment, parseRating(b.rating ?? 5), visible]
    );
    res.status(201).json(dto(rows[0]));
  })
);


// Ulasan dari pelanggan: hanya untuk pesanan yang sudah Selesai.
// Masuk dalam keadaan tersembunyi sampai admin menampilkannya.
const reviewLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Terlalu banyak ulasan dari perangkat ini. Coba lagi nanti.' },
});

router.post(
  '/review',
  reviewLimiter,
  wrap(async (req, res) => {
    const b = req.body ?? {};
    const orderNumber = str(b.orderNumber, 32);
    const comment = str(b.comment, 500);
    if (!orderNumber) throw bad('Kode pesanan wajib diisi');
    if (!comment) throw bad('Ulasan tidak boleh kosong');
    const rating = parseRating(b.rating);
    const { rows: found } = await query('SELECT customer_name, status FROM orders WHERE order_number = $1', [orderNumber]);
    if (!found[0]) throw new HttpError(404, 'Pesanan tidak ditemukan');
    if (found[0].status !== 'Selesai') throw new HttpError(409, 'Ulasan hanya bisa dikirim setelah pesanan selesai');
    const name = String(found[0].customer_name).trim().split(/\s+/)[0].slice(0, 30) || 'Pelanggan';
    await query(
      'INSERT INTO testimonials (customer_name, comment, rating, is_visible) VALUES ($1, $2, $3, FALSE)',
      [name, comment, rating]
    );
    res.status(201).json({ ok: true });
  })
);

router.patch(
  '/:id',
  requireAuth('admin'),
  wrap(async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) throw bad('ID tidak valid');
    const b = req.body ?? {};
    const sets = [];
    const vals = [];
    const add = (col, v) => {
      vals.push(v);
      sets.push(`${col} = $${vals.length}`);
    };
    if (b.customerName !== undefined) {
      const n = str(b.customerName, 100);
      if (!n) throw bad('Nama tidak boleh kosong');
      add('customer_name', n);
    }
    if (b.comment !== undefined) {
      const c = str(b.comment, 500);
      if (!c) throw bad('Komentar tidak boleh kosong');
      add('comment', c);
    }
    if (b.rating !== undefined) add('rating', parseRating(b.rating));
    if (b.status !== undefined) add('is_visible', b.status === 'Tampilkan');
    else if (b.isApproved !== undefined) add('is_visible', Boolean(b.isApproved));
    if (!sets.length) throw bad('Tidak ada data yang diubah');
    vals.push(Number(req.params.id));
    const { rows } = await query(`UPDATE testimonials SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING ${COLS}`, vals);
    if (!rows[0]) throw new HttpError(404, 'Testimoni tidak ditemukan');
    res.json(dto(rows[0]));
  })
);

router.delete(
  '/:id',
  requireAuth('admin'),
  wrap(async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) throw bad('ID tidak valid');
    const r = await query('DELETE FROM testimonials WHERE id = $1', [Number(req.params.id)]);
    if (!r.rowCount) throw new HttpError(404, 'Testimoni tidak ditemukan');
    res.status(204).end();
  })
);

export default router;
