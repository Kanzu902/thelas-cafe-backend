import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { query } from '../db.js';
import { signToken, requireAuth } from '../middleware/auth.js';

const router = Router();

const MAX_ATTEMPTS = 5; // salah PIN berturut-turut sebelum akun dikunci
const LOCK_MINUTES = 15;
const DUMMY_HASH = bcrypt.hashSync('000000', 10); // supaya waktu respons sama walau username tidak ada

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30, // per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan login. Coba lagi beberapa menit lagi.' },
});

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const username = String(req.body?.username ?? '').trim().toLowerCase();
    const pin = String(req.body?.pin ?? '');
    if (!username || !/^\d{4,8}$/.test(pin)) {
      return res.status(400).json({ error: 'Username dan PIN (4-8 digit) wajib diisi' });
    }

    const { rows } = await query(
      `SELECT id, name, username, role, job_title, pin_hash, is_active, locked_until
         FROM staff WHERE username = $1`,
      [username]
    );
    const s = rows[0];

    if (s?.locked_until && new Date(s.locked_until) > new Date()) {
      return res.status(429).json({ error: 'Akun dikunci sementara karena terlalu banyak salah PIN. Coba lagi nanti.' });
    }

    const pinOk = await bcrypt.compare(pin, s?.pin_hash ?? DUMMY_HASH);

    if (!s || !s.is_active || !pinOk) {
      if (s) {
        await query(
          `UPDATE staff SET
             failed_attempts = CASE WHEN failed_attempts + 1 >= $2::int THEN 0 ELSE failed_attempts + 1 END,
             locked_until    = CASE WHEN failed_attempts + 1 >= $2::int
                                    THEN now() + make_interval(mins => $3::int) ELSE locked_until END
           WHERE id = $1`,
          [s.id, MAX_ATTEMPTS, LOCK_MINUTES]
        );
      }
      return res.status(401).json({ error: 'Username atau PIN salah' });
    }

    await query('UPDATE staff SET failed_attempts = 0, locked_until = NULL WHERE id = $1', [s.id]);

    res.json({
      token: signToken(s),
      user: { id: s.id, name: s.name, username: s.username, role: s.role, job_title: s.job_title },
    });
  } catch (e) {
    next(e);
  }
});

router.get('/me', requireAuth(), (req, res) => {
  res.json({ user: req.user });
});

export default router;
