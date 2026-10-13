import { Router } from 'express';
import { query } from '../db.js';

const router = Router();

// GET /api/products (publik): katalog menu, bentuk sama dengan src/data/products.ts
router.get('/', async (req, res, next) => {
  try {
    const result = await query(`
      SELECT
        p.id,
        p.name,
        c.name AS category,
        p.description,
        p.image_url AS image,
        p.is_available AS available,
        COALESCE(
          json_agg(
            json_build_object('name', v.name, 'price', v.price)
            ORDER BY v.id
          ) FILTER (WHERE v.id IS NOT NULL),
          '[]'::json
        ) AS variants
      FROM products p
      JOIN categories c ON c.id = p.category_id
      LEFT JOIN product_variants v ON v.product_id = p.id
      GROUP BY p.id, p.name, c.name, c.sort_order, p.description, p.image_url, p.is_available
      ORDER BY c.sort_order, p.id
    `);
    res.json(result.rows ?? result);
  } catch (err) {
    next(err);
  }
});

export default router;