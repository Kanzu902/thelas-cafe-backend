import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { PIN_RULE_MESSAGE, isValidPin } from '../pin.js';

const router = Router();
router.use(requireAuth('admin'));

const ROLES = ['kasir', 'admin'];
const USERNAME_RE = /^[a-z0-9_.-]{3,50}$/;
const COLS = 'id, name, username, role, job_title, is_active, created_at';
const bad = (res, msg) => res.status(400).json({ error: msg });

router.get('/', async (req, res, next) => {
  try {
    const { rows } = await query(`SELECT ${COLS} FROM staff ORDER BY id`);
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const b = req.body ?? {};
    const name = String(b.name ?? '').trim();
    const username = String(b.username ?? '').trim().toLowerCase();
    const jobTitle = b.job_title ? String(b.job_title).trim().slice(0, 60) : null;
    const pin = String(b.pin ?? '');

    if (!name || name.length > 100) return bad(res, 'Nama wajib diisi (maks 100 karakter)');
    if (!USERNAME_RE.test(username)) return bad(res, 'Username 3-50 karakter: huruf kecil, angka, titik, strip, underscore');
    if (!ROLES.includes(b.role)) return bad(res, 'Role harus kasir atau admin');
    if (!isValidPin(pin)) return bad(res, PIN_RULE_MESSAGE);

    const pinHash = await bcrypt.hash(pin, 10);
    const { rows } = await query(
      `INSERT INTO staff (name, username, role, job_title, pin_hash)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${COLS}`,
      [name, username, b.role, jobTitle, pinHash]
    );
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Username sudah dipakai' });
    next(e);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return bad(res, 'ID tidak valid');
    const b = req.body ?? {};

    if (id === req.user.id && ((b.role !== undefined && b.role !== req.user.role) || b.is_active === false)) {
      return bad(res, 'Tidak bisa mengubah role atau menonaktifkan akun Anda sendiri');
    }

    const sets = [];
    const vals = [];
    const add = (col, v) => {
      vals.push(v);
      sets.push(`${col} = $${vals.length}`);
    };

    if (b.name !== undefined) {
      const n = String(b.name).trim();
      if (!n || n.length > 100) return bad(res, 'Nama tidak valid');
      add('name', n);
    }
    if (b.job_title !== undefined) add('job_title', b.job_title ? String(b.job_title).trim().slice(0, 60) : null);
    if (b.role !== undefined) {
      if (!ROLES.includes(b.role)) return bad(res, 'Role harus kasir atau admin');
      add('role', b.role);
    }
    if (b.is_active !== undefined) add('is_active', Boolean(b.is_active));
    if (!sets.length) return bad(res, 'Tidak ada data yang diubah');

    vals.push(id);
    const { rows } = await query(
      `UPDATE staff SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING ${COLS}`,
      vals
    );
    if (!rows[0]) return res.status(404).json({ error: 'Staf tidak ditemukan' });
    res.json(rows[0]);
  } catch (e) {
    next(e);
  }
});

router.put('/:id/pin', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return bad(res, 'ID tidak valid');
    const pin = String(req.body?.pin ?? '');
    if (!isValidPin(pin)) return bad(res, PIN_RULE_MESSAGE);

    const pinHash = await bcrypt.hash(pin, 10);
    const { rowCount } = await query(
      'UPDATE staff SET pin_hash = $1, failed_attempts = 0, locked_until = NULL WHERE id = $2',
      [pinHash, id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Staf tidak ditemukan' });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

export default router;
