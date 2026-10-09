import jwt from 'jsonwebtoken';
import { query } from '../db.js';

export function signToken(staff) {
  return jwt.sign({ role: staff.role, name: staff.name }, process.env.JWT_SECRET, {
    subject: String(staff.id),
    expiresIn: process.env.JWT_EXPIRES_IN || '8h',
    algorithm: 'HS256',
  });
}

// requireAuth()           -> semua staf yang login
// requireAuth('admin')    -> hanya admin
// Role dan status aktif dibaca dari database di setiap request, jadi
// akun yang dinonaktifkan atau diturunkan role-nya langsung berlaku.
export function requireAuth(...roles) {
  return async (req, res, next) => {
    try {
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : null;
      if (!token) return res.status(401).json({ error: 'Perlu login' });

      let payload;
      try {
        payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
      } catch {
        return res.status(401).json({ error: 'Sesi berakhir, silakan login ulang' });
      }

      const { rows } = await query('SELECT id, name, role, is_active FROM staff WHERE id = $1', [
        Number(payload.sub),
      ]);
      const s = rows[0];
      if (!s || !s.is_active) return res.status(401).json({ error: 'Akun tidak aktif' });
      if (roles.length && !roles.includes(s.role)) {
        return res.status(403).json({ error: 'Anda tidak punya akses ke fitur ini' });
      }

      req.user = { id: Number(s.id), name: s.name, role: s.role };
      next();
    } catch (e) {
      next(e);
    }
  };
}
