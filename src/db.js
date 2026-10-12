import pg from 'pg';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL belum diisi di file .env');
  process.exit(1);
}

// bigint (id, count, sum) dikembalikan sebagai angka, bukan teks. Aman: nilainya jauh di bawah 2^53.
pg.types.setTypeParser(20, (v) => parseInt(v, 10));

const useSsl = process.env.PGSSL === 'true' || /neon\.tech|supabase\.co/.test(process.env.DATABASE_URL);

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
  max: 10,
});

export const query = (text, params) => pool.query(text, params);

// Menjalankan beberapa query sebagai satu kesatuan: semua berhasil, atau semua dibatalkan.
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* abaikan */
    }
    throw e;
  } finally {
    client.release();
  }
}
