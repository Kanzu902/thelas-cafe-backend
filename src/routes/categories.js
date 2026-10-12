import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError, bad, str, wrap } from '../util.js';

const router = Router();
const dto = (r) => ({ id: String(r.id), name: r.name, order: r.sort_order });

router.get(
  '/',
  wrap(async (req, res) => {
    const { rows } = await query('SELECT id, name, sort_order FROM categories ORDER BY sort_order, id');
    res.json(rows.map(dto));
  })
);

// Simpan (tambah atau ubah). id angka = ubah yang ada; id lain (dibuat browser) = tambah baru.
router.post(
  '/',
  requireAuth('admin'),
  wrap(async (req, res) => {
    const b = req.body ?? {};
    const name = str(b.name, 60);
    if (!name) throw bad('Nama kategori wajib diisi');
    const order = Number.isFinite(Number(b.order)) ? Math.trunc(Number(b.order)) : 0;
    const idNum = /^\d+$/.test(String(b.id ?? '')) ? Number(b.id) : null;
    try {
      let row = null;
      if (idNum !== null) {
        row = (await query('UPDATE categories SET name = $2, sort_order = $3 WHERE id = $1 RETURNING id, name, sort_order', [idNum, name, order])).rows[0];
      }
      if (!row) {
        row = (
          await query(
            `INSERT INTO categories (name, sort_order) VALUES ($1, $2)
             ON CONFLICT (name) DO UPDATE SET sort_order = EXCLUDED.sort_order RETURNING id, name, sort_order`,
            [name, order]
          )
        ).rows[0];
      }
      res.json(dto(row));
    } catch (e) {
      if (e.code === '23505') throw new HttpError(409, 'Nama kategori sudah dipakai');
      throw e;
    }
  })
);

router.delete(
  '/:id',
  requireAuth('admin'),
  wrap(async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) throw bad('ID tidak valid');
    try {
      const r = await query('DELETE FROM categories WHERE id = $1', [Number(req.params.id)]);
      if (!r.rowCount) throw new HttpError(404, 'Kategori tidak ditemukan');
      res.status(204).end();
    } catch (e) {
      if (e.code === '23503') throw new HttpError(409, 'Kategori masih dipakai oleh menu, pindahkan menunya dulu.');
      throw e;
    }
  })
);

export default router;
