import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError, bad, str, wrap } from '../util.js';

const router = Router();

// Publik: peta { productId: jumlah } supaya menu bisa menandai produk habis
router.get(
  '/',
  wrap(async (req, res) => {
    const { rows } = await query('SELECT product_id, quantity FROM stocks');
    res.json(Object.fromEntries(rows.map((r) => [r.product_id, r.quantity])));
  })
);

// Staf: atur stok manual. Setiap perubahan dicatat di stock_movements.
router.put(
  '/:productId',
  requireAuth(),
  wrap(async (req, res) => {
    const id = str(req.params.productId, 40);
    const n = Number(req.body?.stock);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw bad('Stok harus bilangan bulat 0 sampai 100000');

    await withTransaction(async (db) => {
      if (!(await db.query('SELECT 1 FROM products WHERE id = $1', [id])).rowCount) {
        throw new HttpError(404, 'Produk tidak ditemukan');
      }
      await db.query('INSERT INTO stocks (product_id) VALUES ($1) ON CONFLICT (product_id) DO NOTHING', [id]);
      const cur = (await db.query('SELECT quantity FROM stocks WHERE product_id = $1 FOR UPDATE', [id])).rows[0];
      if (cur.quantity === n) return;
      await db.query('UPDATE stocks SET quantity = $2 WHERE product_id = $1', [id, n]);
      await db.query(
        `INSERT INTO stock_movements (product_id, change_qty, qty_after, reason, staff_id, note)
         VALUES ($1, $2, $3, 'manual_adjustment', $4, 'Penyesuaian stok')`,
        [id, n - cur.quantity, n, req.user.id]
      );
    });
    res.json({ productId: id, stock: n });
  })
);

export default router;
