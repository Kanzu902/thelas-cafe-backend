import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { bad, wrap } from '../util.js';

const router = Router();

// Rentang tanggal dari ?from=YYYY-MM-DD&to=YYYY-MM-DD (zona waktu Jakarta).
// Bawaan: 30 hari terakhir. Mengembalikan [awal, akhir) sebagai timestamptz.
function getRange(req) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const { from, to } = req.query;
  if ((from && !re.test(from)) || (to && !re.test(to))) {
    throw bad('Format tanggal harus YYYY-MM-DD');
  }
  return [from || null, to || null];
}

const START = `COALESCE($1::date, (now() AT TIME ZONE 'Asia/Jakarta')::date - 29)::timestamp AT TIME ZONE 'Asia/Jakarta'`;
const END = `(COALESCE($2::date, (now() AT TIME ZONE 'Asia/Jakarta')::date) + 1)::timestamp AT TIME ZONE 'Asia/Jakarta'`;

// Penjualan harian: pendapatan kotor, retur, dan bersih per hari.
router.get(
  '/daily-sales',
  requireAuth('admin'),
  wrap(async (req, res) => {
    const [from, to] = getRange(req);
    const { rows } = await query(
      `WITH paid AS (
         SELECT (paid_at AT TIME ZONE 'Asia/Jakarta')::date AS day,
                count(*)::int AS orders, sum(amount)::int AS gross
         FROM payments
         WHERE status IN ('Lunas','Dikembalikan')
           AND paid_at >= ${START} AND paid_at < ${END}
         GROUP BY 1),
       ref AS (
         SELECT (created_at AT TIME ZONE 'Asia/Jakarta')::date AS day,
                sum(refund_amount)::int AS refunds
         FROM returns
         WHERE created_at >= ${START} AND created_at < ${END}
         GROUP BY 1)
       SELECT to_char(COALESCE(p.day, r.day), 'YYYY-MM-DD') AS date,
              COALESCE(p.orders, 0) AS orders,
              COALESCE(p.gross, 0) AS gross,
              COALESCE(r.refunds, 0) AS refunds,
              COALESCE(p.gross, 0) - COALESCE(r.refunds, 0) AS net
       FROM paid p FULL JOIN ref r ON p.day = r.day
       ORDER BY 1 DESC`,
      [from, to]
    );
    res.json(rows);
  })
);

// Produk terlaris berdasarkan jumlah terjual (hanya pesanan yang sudah dibayar).
router.get(
  '/top-products',
  requireAuth('admin'),
  wrap(async (req, res) => {
    const [from, to] = getRange(req);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
    const { rows } = await query(
      `SELECT oi.product_name AS name, oi.category_name AS category,
              sum(oi.quantity)::int AS qty_sold, sum(oi.line_total)::int AS revenue
       FROM order_items oi
       JOIN payments p ON p.order_id = oi.order_id
       WHERE p.status IN ('Lunas','Dikembalikan')
         AND p.paid_at >= ${START} AND p.paid_at < ${END}
       GROUP BY oi.product_name, oi.category_name
       ORDER BY qty_sold DESC, revenue DESC
       LIMIT $3`,
      [from, to, limit]
    );
    res.json(rows);
  })
);

// Pendapatan per metode bayar (QRIS, Tunai, Transfer).
router.get(
  '/payment-methods',
  requireAuth('admin'),
  wrap(async (req, res) => {
    const [from, to] = getRange(req);
    const { rows } = await query(
      `SELECT method, count(*)::int AS transactions, sum(amount)::int AS total
       FROM payments
       WHERE status IN ('Lunas','Dikembalikan')
         AND paid_at >= ${START} AND paid_at < ${END}
       GROUP BY method
       ORDER BY total DESC`,
      [from, to]
    );
    res.json(rows);
  })
);

export default router;