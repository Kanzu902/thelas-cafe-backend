import 'dotenv/config'; // harus paling atas
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { query } from './db.js';
import authRoutes from './routes/auth.js';
import staffRoutes from './routes/staff.js';

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('JWT_SECRET wajib diisi minimal 32 karakter acak (lihat .env.example)');
  process.exit(1);
}

const app = express();
app.set('trust proxy', 1); // Render berada di belakang proxy
app.use(helmet());

const origins = (process.env.CORS_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors({ origin: origins.length ? origins : false }));
app.use(express.json({ limit: '100kb' }));

app.get('/api/health', async (req, res) => {
  try {
    await query('SELECT 1');
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'database tidak terhubung' });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/staff', staffRoutes);

app.use((req, res) => res.status(404).json({ error: 'Endpoint tidak ditemukan' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Terjadi kesalahan pada server' });
});

const port = process.env.PORT || 3001;
app.listen(port, () => console.log(`API Thela's Cafe berjalan di port ${port}`));
