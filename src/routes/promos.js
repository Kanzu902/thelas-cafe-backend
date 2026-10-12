import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError, bad, str, wrap } from '../util.js';

const router = Router();
const COLS = 'id, title, description, code, discount_text, valid_until, is_active, created_at';
const dto = (r) => ({
  id: String(r.id),
  title: r.title,
  description: r.description,
  code: r.code ?? undefined,
  discountText: r.discount_text ?? undefined,
  validUntil: r.valid_until ?? undefined,
  isActive: r.is_active,
  createdAt: r.created_at.toISOString(),
});

router.get(
  '/',
  wrap(async (req, res) => {
    const { rows } = await query(`SELECT ${COLS} FROM promos ORDER BY id DESC`);
    res.json(rows.map(dto));
  })
);

// Simpan (tambah atau ubah). id angka = ubah yang ada.
router.post(
  '/',
  requireAuth('admin'),
  wrap(async (req, res) => {
    const b = req.body ?? {};
    const title = str(b.title, 120);
    if (!title) throw bad('Judul promo wajib diisi');
    const v = [
      title,
      str(b.description, 400),
      str(b.code, 30).toUpperCase() || null,
      str(b.discountText, 50) || null,
      str(b.validUntil, 60) || null,
      b.isActive !== false,
    ];
    const idNum = /^\d+$/.test(String(b.id ?? '')) ? Number(b.id) : null;
    try {
      let row = null;
      if (idNum !== null) {
        row = (
          await query(
            `UPDATE promos SET title=$2, description=$3, code=$4, discount_text=$5, valid_until=$6, is_active=$7
              WHERE id=$1 RETURNING ${COLS}`,
            [idNum, ...v]
          )
        ).rows[0];
      }
      if (!row) {
        row = (
          await query(
            `INSERT INTO promos (title, description, code, discount_text, valid_until, is_active)
             VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${COLS}`,
            v
          )
        ).rows[0];
      }
      res.json(dto(row));
    } catch (e) {
      if (e.code === '23505') throw new HttpError(409, 'Kode promo sudah dipakai');
      throw e;
    }
  })
);

router.delete(
  '/:id',
  requireAuth('admin'),
  wrap(async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) throw bad('ID tidak valid');
    const r = await query('DELETE FROM promos WHERE id = $1', [Number(req.params.id)]);
    if (!r.rowCount) throw new HttpError(404, 'Promo tidak ditemukan');
    res.status(204).end();
  })
);

export default router;
