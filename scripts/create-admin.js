// Membuat akun staf (admin atau kasir). Jalankan:  npm run create-admin
import 'dotenv/config';
import readline from 'node:readline/promises';
import bcrypt from 'bcryptjs';
import { pool } from '../src/db.js';
import { PIN_RULE_MESSAGE, isValidPin } from '../src/pin.js';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const username = (await rl.question('Username (huruf kecil, tanpa spasi): ')).trim().toLowerCase();
const name = (await rl.question('Nama lengkap: ')).trim();
const role = ((await rl.question('Role (admin/kasir) [admin]: ')).trim().toLowerCase()) || 'admin';
const pin = (await rl.question('PIN baru (6-8 digit disarankan, BUKAN 1234 atau 8888): ')).trim();
rl.close();

if (!/^[a-z0-9_.-]{3,50}$/.test(username)) {
  console.error('Username tidak valid (3-50 karakter: huruf kecil, angka, titik, strip, underscore).');
  process.exit(1);
}
if (!['admin', 'kasir'].includes(role)) {
  console.error('Role harus admin atau kasir.');
  process.exit(1);
}
if (!name) {
  console.error('Nama wajib diisi.');
  process.exit(1);
}
if (!isValidPin(pin)) {
  console.error(PIN_RULE_MESSAGE);
  process.exit(1);
}

try {
  const pinHash = await bcrypt.hash(pin, 10);
  const { rows } = await pool.query(
    `INSERT INTO staff (name, username, role, job_title, pin_hash)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, username`,
    [name, username, role, role === 'admin' ? 'Admin & Pengelola' : 'Kasir POS', pinHash]
  );
  console.log(`Akun dibuat: id=${rows[0].id}, username=${rows[0].username}`);
} catch (e) {
  console.error(e.code === '23505' ? 'Username sudah dipakai.' : e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
