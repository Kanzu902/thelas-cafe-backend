import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError, bad, str, wrap } from '../util.js';

const router = Router();
router.use(requireAuth());

const REASONS = ['pesanan_salah', 'komplain_rasa', 'dibatalkan_customer', 'lainnya'];

const SELECT = `
  SELECT r.id, r.reason_category, r.reason_details, r.refund_amount, r.created_at,
         o.order_number, o.customer_name, s.name AS processed_by
    FROM returns r
    JOIN orders o ON o.id = r.order_id
    LEFT JOIN staff s ON s.id = r.processed_by`;

const toDto = (r) => ({
  id: String(r.id),
  orderNumber: r.order_number,
  customerName: r.customer_name,
  reasonCategory: r.reason_category,
  reasonDetails: r.reason_details ?? undefined,
  processedBy: r.processed_by ?? '-',
  refundAmount: r.refund_amount,
  createdAt: r.created_at.toISOString(),
});

router.get(
  '/',
  wrap(async (req, res) => {
    const { rows } = await query(`${SELECT} ORDER BY r.created_at DESC LIMIT 500`);
    res.json(rows.map(toDto));
  })
);

// Satu transaksi: catat retur + tandai pembayaran Dikembalikan. Pencatat diambil dari login, bukan dari browser.
router.post(
  '/',
  wrap(async (req, res) => {
    const b = req.body ?? {};
    if (!REASONS.includes(b.reasonCategory)) throw bad('Kategori alasan tidak valid');

    const dto = await withTransaction(async (db) => {
      const o = (
        await db.query(
          `SELECT o.id, o.total, p.id AS pay_id, p.status AS pay_status
             FROM orders o JOIN payments p ON p.order_id = o.id
            WHERE o.order_number = $1 FOR UPDATE OF o, p`,
          [str(b.orderNumber, 32)]
        )
      ).rows[0];
      if (!o) throw new HttpError(404, 'Pesanan tidak ditemukan');
      if (o.pay_status !== 'Lunas' && o.pay_status !== 'Dikembalikan') {
        throw new HttpError(409, 'Hanya pesanan yang sudah lunas yang bisa diretur.');
      }
      if ((await db.query('SELECT 1 FROM returns WHERE order_id = $1', [o.id])).rowCount) {
        throw new HttpError(409, 'Pesanan ini sudah pernah diretur.');
      }
      const refund = b.refundAmount == null ? o.total : Number(b.refundAmount);
      if (!Number.isInteger(refund) || refund < 0 || refund > o.total) {
        throw bad('Jumlah refund harus 0 sampai total pesanan');
      }
      const ins = await db.query(
        `INSERT INTO returns (order_id, reason_category, reason_details, refund_amount, processed_by)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [o.id, b.reasonCategory, str(b.reasonDetails, 1000) || null, refund, req.user.id]
      );
      if (o.pay_status === 'Lunas') await db.query("UPDATE payments SET status = 'Dikembalikan' WHERE id = $1", [o.pay_id]);
      return toDto((await db.query(`${SELECT} WHERE r.id = $1`, [ins.rows[0].id])).rows[0]);
    });
    res.status(201).json(dto);
  })
);

export default router;
