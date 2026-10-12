import jwt from 'jsonwebtoken';
import { query } from '../db.js';

export function signToken(staff) {
  return jwt.sign({ role: staff.role, name: staff.name }, process.env.JWT_SECRET, {
    subject: String(staff.id),
    expiresIn: process.env.JWT_EXPIRES_IN || '8h',
    algorithm: 'HS256',
  });
}

// Mengembalikan staf aktif dari token, atau null. Role dan status aktif dibaca dari database
// di setiap request, jadi akun yang dinonaktifkan atau diturunkan role-nya langsung berlaku.
async function staffFromRequest(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return { token: false, staff: null };
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return { token: true, staff: null };
  }
  const { rows } = await query('SELECT id, name, role, is_active FROM staff WHERE id = $1', [Number(payload.sub)]);
  const s = rows[0];
  return { token: true, staff: s && s.is_active ? { id: Number(s.id), name: s.name, role: s.role } : null };
}

// requireAuth()         -> semua staf yang login
// requireAuth('admin')  -> hanya admin
export function requireAuth(...roles) {
  return async (req, res, next) => {
    try {
      const { token, staff } = await staffFromRequest(req);
      if (!token) return res.status(401).json({ error: 'Perlu login' });
      if (!staff) return res.status(401).json({ error: 'Sesi berakhir, silakan login ulang' });
      if (roles.length && !roles.includes(staff.role)) {
        return res.status(403).json({ error: 'Anda tidak punya akses ke fitur ini' });
      }
      req.user = staff;
      next();
    } catch (e) {
      next(e);
    }
  };
}

// Untuk endpoint publik yang tampil berbeda bagi staf (mis. testimoni tersembunyi).
// Token tidak valid diperlakukan sebagai pengunjung biasa.
export async function optionalAuth(req, res, next) {
  try {
    const { staff } = await staffFromRequest(req);
    if (staff) req.user = staff;
    next();
  } catch (e) {
    next(e);
  }
}
