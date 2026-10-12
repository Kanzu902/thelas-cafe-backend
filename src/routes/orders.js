import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { randomInt } from 'node:crypto';
import { query, withTransaction } from '../db.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import { HttpError, bad, str, normalizeWhatsapp, wrap } from '../util.js';

const router = Router();

const ORDER_TYPES = ['dine_in', 'takeaway'];
const ORDER_STATUSES = ['Pesanan Diterima', 'Sedang Diproses', 'Sedang Disiapkan', 'Siap Diambil', 'Selesai', 'Dibatalkan'];
const PAY_METHODS = ['QRIS', 'Tunai', 'Transfer'];
const SERVICE_RATE = 0.05;
const WALK_IN_WA = '081234567890'; // nomor tiruan di input manual Kasir: bukan pelanggan sungguhan

// ---------- bentuk data yang dikirim ke frontend (sama dengan OrderData lama) ----------
const ORDER_SELECT = `
  SELECT o.id AS _id, o.order_number, o.customer_name, o.whatsapp, o.order_type, o.table_number,
         o.status, o.customer_notes, o.subtotal, o.service_fee, o.total, o.created_at, o.updated_at,
         p.method, p.status AS payment_status, p.cash_received, p.cash_change, p.transfer_ref,
         COALESCE((SELECT json_agg(json_build_object(
                 'id', oi.id, 'productId', oi.product_id, 'name', oi.product_name,
                 'category', oi.category_name, 'variantName', oi.variant_name,
                 'price', oi.unit_price, 'quantity', oi.quantity, 'notes', oi.notes,
                 'image', pr.image_url) ORDER BY oi.id)
               FROM order_items oi LEFT JOIN products pr ON pr.id = oi.product_id
              WHERE oi.order_id = o.id), '[]'::json) AS items,
         r.reason_category, r.reason_details, r.created_at AS returned_at, rs.name AS returned_by
    FROM orders o
    JOIN payments p ON p.order_id = o.id
    LEFT JOIN LATERAL (SELECT * FROM returns WHERE order_id = o.id ORDER BY id DESC LIMIT 1) r ON TRUE
    LEFT JOIN staff rs ON rs.id = r.processed_by`;

function toDto(r) {
  const dto = {
    id: r.order_number,
    orderNumber: r.order_number,
    customerName: r.customer_name,
    whatsapp: r.whatsapp,
    orderType: r.order_type,
    tableNumber: r.table_number,
    paymentMethod: r.method,
    paymentStatus: r.payment_status,
    subtotal: r.subtotal,
    serviceFee: r.service_fee,
    total: r.total,
    status: r.status,
    customerNotes: r.customer_notes ?? undefined,
    items: r.items.map((i) => ({
      itemKey: `${i.productId}_${i.variantName}_${i.id}`,
      productId: i.productId,
      name: i.name,
      category: i.category ?? undefined,
      variantName: i.variantName,
      price: i.price,
      quantity: i.quantity,
      notes: i.notes ?? undefined,
      image: i.image ?? undefined,
    })),
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
  if (r.cash_received != null) dto.cashReceived = r.cash_received;
  if (r.cash_change != null) dto.cashChange = r.cash_change;
  if (r.transfer_ref) dto.transferRef = r.transfer_ref;
  if (r.reason_category) {
    dto.returnCategory = r.reason_category;
    dto.returnReason = r.reason_details ?? undefined;
    dto.returnedAt = r.returned_at.toISOString();
    dto.returnedBy = r.returned_by ?? undefined;
  }
  return dto;
}

async function fetchOrders(db, where, params, tail = '') {
  const { rows } = await db.query(`${ORDER_SELECT} ${where} ${tail}`, params);
  return rows.map(toDto);
}

// ---------- pembantu ----------
// Kode pesanan acak (bukan urutan) supaya tidak bisa ditebak orang lain.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newOrderNumber() {
  let s = '';
  for (let i = 0; i < 6; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return `THELA-${s}`;
}

function parseItems(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 50) throw bad('Pesanan harus berisi 1-50 item');
  return raw.map((it) => {
    const productId = str(it?.productId, 40);
    const variantName = str(it?.variantName, 60) || 'Standard';
    const quantity = Number(it?.quantity);
    if (!productId || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) throw bad('Item pesanan tidak valid');
    return { productId, variantName, quantity, notes: str(it?.notes, 300) || null };
  });
}

// Harga SELALU diambil dari database. Harga kiriman browser diabaikan.
async function priceLines(db, lines) {
  const ids = [...new Set(lines.map((l) => l.productId))];
  const { rows } = await db.query(
    `SELECT p.id, p.name, p.is_available, c.name AS category, v.name AS variant, v.price
       FROM products p
       JOIN categories c ON c.id = p.category_id
       JOIN product_variants v ON v.product_id = p.id
      WHERE p.id = ANY($1::text[])`,
    [ids]
  );
  const byKey = new Map(rows.map((r) => [`${r.id}\u0000${r.variant}`, r]));
  return lines.map((l) => {
    const r = byKey.get(`${l.productId}\u0000${l.variantName}`);
    if (!r) throw bad(`Menu tidak ditemukan: ${l.productId} (${l.variantName})`);
    if (!r.is_available) throw new HttpError(409, `${r.name} sedang tidak tersedia`);
    return { ...l, name: r.name, category: r.category, unitPrice: r.price };
  });
}

function totals(priced) {
  const subtotal = priced.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  const serviceFee = Math.round(subtotal * SERVICE_RATE);
  return { subtotal, serviceFee, total: subtotal + serviceFee };
}

// deltas: Map(productId -> perubahan stok; negatif = berkurang). Baris stok dikunci (FOR UPDATE)
// sehingga dua pesanan bersamaan tidak bisa sama-sama mengambil stok terakhir.
async function applyStockDelta(db, deltas, meta) {
  const ids = [...deltas.keys()].sort();
  if (!ids.length) return;
  await db.query(
    'INSERT INTO stocks (product_id) SELECT unnest($1::text[]) ON CONFLICT (product_id) DO NOTHING',
    [ids]
  );
  const { rows } = await db.query(
    `SELECT s.product_id, s.quantity, p.name
       FROM stocks s JOIN products p ON p.id = s.product_id
      WHERE s.product_id = ANY($1::text[])
      ORDER BY s.product_id
      FOR UPDATE OF s`,
    [ids]
  );
  for (const r of rows) {
    const change = deltas.get(r.product_id);
    const after = r.quantity + change;
    if (after < 0) throw new HttpError(409, `Stok ${r.name} tidak cukup (tersisa ${r.quantity})`);
    if (change === 0) continue;
    await db.query('UPDATE stocks SET quantity = $2 WHERE product_id = $1', [r.product_id, after]);
    await db.query(
      `INSERT INTO stock_movements (product_id, change_qty, qty_after, reason, order_id, staff_id, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [r.product_id, change, after, meta.reason, meta.orderId ?? null, meta.staffId ?? null, meta.note ?? null]
    );
  }
}

const insertItem = (db, orderId, l) =>
  db.query(
    `INSERT INTO order_items (order_id, product_id, product_name, category_name, variant_name, unit_price, quantity, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [orderId, l.productId, l.name, l.category, l.variantName, l.unitPrice, l.quantity, l.notes]
  );

const lockOrder = async (db, number) => {
  const { rows } = await db.query(
    `SELECT o.id, o.status, o.total, p.id AS pay_id, p.status AS pay_status, p.method
       FROM orders o JOIN payments p ON p.order_id = o.id
      WHERE o.order_number = $1
      FOR UPDATE OF o, p`,
    [number]
  );
  if (!rows[0]) throw new HttpError(404, 'Pesanan tidak ditemukan');
  return rows[0];
};

const createLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => Boolean(req.user), // staf tidak dibatasi
  message: { error: 'Terlalu banyak pesanan dari perangkat ini. Coba lagi beberapa menit lagi.' },
});
const lookupLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' },
});

// ---------- POST /api/orders : buat pesanan (pelanggan atau kasir) ----------
router.post(
  '/',
  optionalAuth,
  createLimiter,
  wrap(async (req, res) => {
    const b = req.body ?? {};
    const staff = req.user ?? null;

    const customerName = str(b.customerName, 100);
    const whatsapp = normalizeWhatsapp(b.whatsapp);
    if (!customerName) throw bad('Nama pemesan wajib diisi');
    if (!whatsapp) throw bad('Nomor WhatsApp tidak valid (contoh: 08123456789)');
    if (!ORDER_TYPES.includes(b.orderType)) throw bad('Tipe pesanan tidak valid');
    const tableNumber = b.orderType === 'dine_in' ? str(b.tableNumber, 10) : null;
    if (b.orderType === 'dine_in' && !tableNumber) throw bad('Nomor meja wajib untuk Makan di Tempat');
    if (!PAY_METHODS.includes(b.paymentMethod)) throw bad('Metode pembayaran tidak valid');
    const lines = parseItems(b.items);
    // Hanya kasir/admin yang boleh langsung membuat pesanan berstatus Lunas
    const paidNow = Boolean(staff) && b.paymentStatus === 'Lunas';

    const dto = await withTransaction(async (db) => {
      const priced = await priceLines(db, lines);
      const { subtotal, serviceFee, total } = totals(priced);

      let customerId = null;
      if (!(staff && whatsapp === WALK_IN_WA)) {
        const c = await db.query(
          `INSERT INTO customers (whatsapp, name) VALUES ($1, $2)
           ON CONFLICT (whatsapp) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
          [whatsapp, customerName]
        );
        customerId = c.rows[0].id;
      }

      let created = null;
      for (let attempt = 0; attempt < 5 && !created; attempt++) {
        const ins = await db.query(
          `INSERT INTO orders (order_number, customer_id, customer_name, whatsapp, order_type, table_number,
                               customer_notes, subtotal, service_fee, total, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (order_number) DO NOTHING RETURNING id`,
          [newOrderNumber(), customerId, customerName, whatsapp, b.orderType, tableNumber,
           str(b.customerNotes, 300) || null, subtotal, serviceFee, total, staff?.id ?? null]
        );
        created = ins.rows[0] ?? null;
      }
      if (!created) throw new Error('Gagal membuat nomor pesanan');
      const orderId = created.id;

      for (const l of priced) await insertItem(db, orderId, l);

      const deltas = new Map();
      for (const l of priced) deltas.set(l.productId, (deltas.get(l.productId) ?? 0) - l.quantity);
      await applyStockDelta(db, deltas, { reason: 'order', orderId, staffId: staff?.id, note: 'Pesanan baru' });

      await db.query(
        `INSERT INTO payments (order_id, method, status, amount, confirmed_by, paid_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [orderId, b.paymentMethod, paidNow ? 'Lunas' : 'Belum Bayar', total, paidNow ? staff.id : null, paidNow ? new Date() : null]
      );

      return (await fetchOrders(db, 'WHERE o.id = $1', [orderId]))[0];
    });

    res.status(201).json(dto);
  })
);

// ---------- GET /api/orders : semua pesanan (staf) ----------
router.get(
  '/',
  requireAuth(),
  wrap(async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 500);
    res.json(await fetchOrders({ query }, '', [limit], 'ORDER BY o.created_at DESC LIMIT $1'));
  })
);

// ---------- POST /api/orders/lookup : pesanan milik perangkat ini (publik, lewat kode pesanan) ----------
router.post(
  '/lookup',
  lookupLimiter,
  wrap(async (req, res) => {
    const nums = Array.isArray(req.body?.numbers)
      ? req.body.numbers.map((n) => str(n, 32)).filter(Boolean).slice(0, 30)
      : [];
    if (!nums.length) return res.json([]);
    res.json(await fetchOrders({ query }, 'WHERE o.order_number = ANY($1::text[])', [nums], 'ORDER BY o.created_at DESC'));
  })
);

// ---------- GET /api/orders/:orderNumber : lacak satu pesanan (publik) ----------
router.get(
  '/:orderNumber',
  lookupLimiter,
  wrap(async (req, res) => {
    const rows = await fetchOrders({ query }, 'WHERE o.order_number = $1', [str(req.params.orderNumber, 32)]);
    if (!rows[0]) throw new HttpError(404, 'Pesanan tidak ditemukan');
    res.json(rows[0]);
  })
);

// ---------- PATCH /api/orders/:orderNumber : ubah pesanan / status / pembayaran (staf) ----------
router.patch(
  '/:orderNumber',
  requireAuth(),
  wrap(async (req, res) => {
    const b = req.body ?? {};
    const staff = req.user;

    const dto = await withTransaction(async (db) => {
      const cur = await lockOrder(db, str(req.params.orderNumber, 32));
      const sets = ['updated_at = now()'];
      const vals = [];
      const setOrder = (col, v) => {
        vals.push(v);
        sets.push(`${col} = $${vals.length}`);
      };
      let status = cur.status;
      let payStatus = cur.pay_status;
      let total = cur.total;

      // 1) data pelanggan
      if (b.customerName !== undefined) {
        const n = str(b.customerName, 100);
        if (!n) throw bad('Nama pelanggan tidak boleh kosong');
        setOrder('customer_name', n);
      }
      if (b.orderType !== undefined) {
        if (!ORDER_TYPES.includes(b.orderType)) throw bad('Tipe pesanan tidak valid');
        setOrder('order_type', b.orderType);
      }
      if (b.tableNumber !== undefined) setOrder('table_number', b.tableNumber ? str(b.tableNumber, 10) : null);
      if (b.customerNotes !== undefined) setOrder('customer_notes', str(b.customerNotes, 300) || null);

      // 2) ubah item: hanya sebelum dibayar. Total dihitung ulang, stok disesuaikan selisihnya.
      if (b.items !== undefined) {
        if (cur.pay_status !== 'Belum Bayar') {
          throw new HttpError(409, 'Item pesanan yang sudah dibayar tidak bisa diubah. Gunakan menu Retur bila perlu.');
        }
        if (cur.status === 'Dibatalkan') throw new HttpError(409, 'Pesanan yang dibatalkan tidak bisa diubah.');
        const priced = await priceLines(db, parseItems(b.items));
        const t = totals(priced);
        total = t.total;

        const old = (await db.query('SELECT product_id, quantity FROM order_items WHERE order_id = $1', [cur.id])).rows;
        const deltas = new Map();
        for (const o of old) deltas.set(o.product_id, (deltas.get(o.product_id) ?? 0) + o.quantity);
        for (const l of priced) deltas.set(l.productId, (deltas.get(l.productId) ?? 0) - l.quantity);
        await applyStockDelta(db, deltas, { reason: 'order', orderId: cur.id, staffId: staff.id, note: 'Ubah pesanan' });

        await db.query('DELETE FROM order_items WHERE order_id = $1', [cur.id]);
        for (const l of priced) await insertItem(db, cur.id, l);
        setOrder('subtotal', t.subtotal);
        setOrder('service_fee', t.serviceFee);
        setOrder('total', t.total);
        await db.query('UPDATE payments SET amount = $2 WHERE id = $1', [cur.pay_id, t.total]);
      }

      // 3) status dapur / pelayanan
      if (b.status !== undefined) {
        if (!ORDER_STATUSES.includes(b.status)) throw bad('Status pesanan tidak valid');
        if (cur.status === 'Dibatalkan' && b.status !== 'Dibatalkan') {
          throw new HttpError(409, 'Pesanan yang sudah dibatalkan tidak bisa dibuka lagi. Buat pesanan baru.');
        }
        if (b.status === 'Dibatalkan' && cur.status !== 'Dibatalkan' && cur.pay_status === 'Belum Bayar') {
          // batal sebelum bayar: stok dikembalikan
          const rows = (
            await db.query('SELECT product_id, SUM(quantity)::int AS qty FROM order_items WHERE order_id = $1 GROUP BY product_id', [cur.id])
          ).rows;
          await applyStockDelta(db, new Map(rows.map((r) => [r.product_id, r.qty])), {
            reason: 'order', orderId: cur.id, staffId: staff.id, note: 'Pesanan dibatalkan',
          });
          await db.query("UPDATE payments SET status = 'Dibatalkan' WHERE id = $1", [cur.pay_id]);
          payStatus = 'Dibatalkan';
        }
        status = b.status;
        setOrder('status', b.status);
      }

      // 4) pembayaran
      if (b.paymentStatus !== undefined && b.paymentStatus !== payStatus) {
        if (b.paymentStatus === 'Lunas') {
          if (payStatus !== 'Belum Bayar') throw new HttpError(409, `Pembayaran tidak bisa dikonfirmasi (status: ${payStatus}).`);
          if (status === 'Dibatalkan') throw new HttpError(409, 'Pesanan yang dibatalkan tidak bisa dibayar.');
          const method = b.paymentMethod ?? cur.method;
          if (!PAY_METHODS.includes(method)) throw bad('Metode pembayaran tidak valid');
          let cashReceived = null;
          let cashChange = null;
          let transferRef = null;
          if (method === 'Tunai') {
            cashReceived = b.cashReceived != null ? Number(b.cashReceived) : total;
            if (!Number.isInteger(cashReceived) || cashReceived < total) throw bad('Uang diterima kurang dari total tagihan');
            cashChange = cashReceived - total; // dihitung server, bukan dari browser
          } else if (method === 'Transfer') {
            transferRef = str(b.transferRef, 100) || null;
          }
          await db.query(
            `UPDATE payments SET status = 'Lunas', method = $2, cash_received = $3, cash_change = $4,
                    transfer_ref = $5, confirmed_by = $6, paid_at = now() WHERE id = $1`,
            [cur.pay_id, method, cashReceived, cashChange, transferRef, staff.id]
          );
          payStatus = 'Lunas';
        } else if (b.paymentStatus === 'Dikembalikan') {
          if (payStatus !== 'Lunas') throw new HttpError(409, 'Hanya pesanan lunas yang bisa dikembalikan.');
          await db.query("UPDATE payments SET status = 'Dikembalikan' WHERE id = $1", [cur.pay_id]);
          payStatus = 'Dikembalikan';
        } else if (b.paymentStatus === 'Dibatalkan') {
          throw new HttpError(409, 'Batalkan pesanan lewat status pesanan "Dibatalkan".');
        } else {
          throw bad('Status pembayaran tidak valid');
        }
      }

      await db.query(`UPDATE orders SET ${sets.join(', ')} WHERE id = $${vals.length + 1}`, [...vals, cur.id]);
      return (await fetchOrders(db, 'WHERE o.id = $1', [cur.id]))[0];
    });

    res.json(dto);
  })
);

// ---------- DELETE /api/orders/:orderNumber : hapus pesanan belum dibayar (admin) ----------
router.delete(
  '/:orderNumber',
  requireAuth('admin'),
  wrap(async (req, res) => {
    await withTransaction(async (db) => {
      const cur = await lockOrder(db, str(req.params.orderNumber, 32));
      if (cur.pay_status === 'Lunas' || cur.pay_status === 'Dikembalikan') {
        throw new HttpError(409, 'Pesanan yang sudah dibayar tidak boleh dihapus. Gunakan menu Retur.');
      }
      if (cur.status !== 'Dibatalkan') {
        const rows = (
          await db.query('SELECT product_id, SUM(quantity)::int AS qty FROM order_items WHERE order_id = $1 GROUP BY product_id', [cur.id])
        ).rows;
        await applyStockDelta(db, new Map(rows.map((r) => [r.product_id, r.qty])), {
          reason: 'order', orderId: cur.id, staffId: req.user.id, note: 'Pesanan dihapus',
        });
      }
      await db.query('DELETE FROM orders WHERE id = $1', [cur.id]);
    });
    res.status(204).end();
  })
);

export default router;
