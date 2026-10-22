import 'dotenv/config'; // harus paling atas
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { query } from './db.js';
import { HttpError } from './util.js';
import authRoutes from './routes/auth.js';
import staffRoutes from './routes/staff.js';
import orderRoutes from './routes/orders.js';
import stockRoutes from './routes/stocks.js';
import returnRoutes from './routes/returns.js';
import categoryRoutes from './routes/categories.js';
import productRoutes from './routes/products.js';
import promoRoutes from './routes/promos.js';
import testimonialRoutes from './routes/testimonials.js';
import reportRoutes from './routes/reports.js';

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('JWT_SECRET wajib diisi minimal 32 karakter acak (lihat .env.example)');
  process.exit(1);
}

const app = express();
app.set('trust proxy', 1); // Render berada di belakang proxy
app.set('etag', false);
app.use(helmet());

const origins = (process.env.CORS_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors({ origin: origins.length ? origins : false }));
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false, message: { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' } }));
app.use(express.json({ limit: '100kb' }));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store'); // data pesanan harus selalu terbaru
  next();
});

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
app.use('/api/orders', orderRoutes);
app.use('/api/stocks', stockRoutes);
app.use('/api/returns', returnRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/products', productRoutes);
app.use('/api/promos', promoRoutes);
app.use('/api/testimonials', testimonialRoutes);
app.use('/api/reports', reportRoutes);

app.use((req, res) => res.status(404).json({ error: 'Endpoint tidak ditemukan' }));
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Format data tidak valid' });
  if (err?.code === '23505') return res.status(409).json({ error: 'Data sudah ada' });
  if (err?.code === '23503') return res.status(409).json({ error: 'Data masih dipakai oleh data lain' });
  console.error(err);
  res.status(500).json({ error: 'Terjadi kesalahan pada server' });
});

const port = process.env.PORT || 3001;
app.listen(port, () => console.log(`API Thela's Cafe berjalan di port ${port}`));
