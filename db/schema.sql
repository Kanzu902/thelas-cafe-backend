-- =====================================================================
-- Thela's Cafe - PostgreSQL schema v1
-- Dibuat dari analisis: firebase.ts, types.ts, products.ts, firebase-blueprint.json
-- Jalankan sekali pada database kosong (Neon / Supabase / lokal).
-- Semua nominal Rupiah disimpan sebagai INTEGER (tanpa desimal).
-- =====================================================================

BEGIN;

-- ---------- Tipe enum (nilai sama persis dengan frontend) ------------
CREATE TYPE order_type        AS ENUM ('dine_in', 'takeaway');
CREATE TYPE order_status      AS ENUM ('Pesanan Diterima', 'Sedang Diproses', 'Sedang Disiapkan',
                                       'Siap Diambil', 'Selesai', 'Dibatalkan');
CREATE TYPE payment_method    AS ENUM ('QRIS', 'Tunai', 'Transfer');
CREATE TYPE payment_status    AS ENUM ('Belum Bayar', 'Lunas', 'Dikembalikan', 'Dibatalkan');
CREATE TYPE return_reason     AS ENUM ('pesanan_salah', 'komplain_rasa', 'dibatalkan_customer', 'lainnya');
CREATE TYPE staff_role        AS ENUM ('kasir', 'admin');
CREATE TYPE stock_move_reason AS ENUM ('initial', 'order', 'manual_adjustment', 'return');

-- ---------- Fungsi pembantu: updated_at otomatis ----------------------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------- STAF (login Kasir / Admin, divalidasi di backend) ---------
CREATE TABLE staff (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        VARCHAR(100) NOT NULL,
  username    VARCHAR(50)  NOT NULL UNIQUE,
  role        staff_role   NOT NULL,
  pin_hash    TEXT         NOT NULL,              -- bcrypt, JANGAN simpan PIN asli
  is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- ---------- KATALOG ---------------------------------------------------
CREATE TABLE categories (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        VARCHAR(60) NOT NULL UNIQUE,
  sort_order  INTEGER     NOT NULL DEFAULT 0
);

CREATE TABLE products (
  id           VARCHAR(40)  PRIMARY KEY,          -- tetap pakai id lama, mis. 'mkn-01'
  category_id  INTEGER      NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  name         VARCHAR(150) NOT NULL,
  description  TEXT         NOT NULL DEFAULT '',
  image_url    TEXT,
  is_available BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX idx_products_category ON products(category_id);

CREATE TABLE product_variants (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  VARCHAR(40) NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name        VARCHAR(60) NOT NULL,               -- Hot / Ice / Standard / Keju / ...
  price       INTEGER     NOT NULL CHECK (price >= 0),
  UNIQUE (product_id, name)
);

-- ---------- INVENTORI -------------------------------------------------
CREATE TABLE stocks (
  product_id  VARCHAR(40) PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  quantity    INTEGER     NOT NULL DEFAULT 15 CHECK (quantity >= 0),  -- 15 = default frontend lama
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- PELANGGAN & PESANAN ---------------------------------------
CREATE TABLE customers (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  whatsapp    VARCHAR(25)  NOT NULL UNIQUE,
  name        VARCHAR(100) NOT NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE orders (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_number   VARCHAR(32)  NOT NULL UNIQUE,    -- kode tampilan, mis. THELA-1234
  customer_id    BIGINT       REFERENCES customers(id) ON DELETE SET NULL,
  customer_name  VARCHAR(100) NOT NULL,           -- snapshot saat order dibuat
  whatsapp       VARCHAR(25)  NOT NULL,
  order_type     order_type   NOT NULL,
  table_number   VARCHAR(10),
  status         order_status NOT NULL DEFAULT 'Pesanan Diterima',
  customer_notes VARCHAR(300),
  subtotal       INTEGER      NOT NULL CHECK (subtotal >= 0),
  service_fee    INTEGER      NOT NULL DEFAULT 0 CHECK (service_fee >= 0),   -- 5% dihitung backend
  total          INTEGER      NOT NULL CHECK (total >= 0),
  created_by     BIGINT       REFERENCES staff(id) ON DELETE SET NULL,      -- terisi bila input manual kasir
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT chk_order_total CHECK (total = subtotal + service_fee)
);
CREATE INDEX idx_orders_created_at ON orders(created_at DESC);
CREATE INDEX idx_orders_status     ON orders(status);
CREATE INDEX idx_orders_whatsapp   ON orders(whatsapp);
CREATE INDEX idx_orders_customer   ON orders(customer_id);

CREATE TABLE order_items (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id      BIGINT       NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id    VARCHAR(40)  NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name  VARCHAR(150) NOT NULL,            -- snapshot: nama/harga bisa berubah kelak
  category_name VARCHAR(60),
  variant_name  VARCHAR(60)  NOT NULL,
  unit_price    INTEGER      NOT NULL CHECK (unit_price >= 0),
  quantity      INTEGER      NOT NULL CHECK (quantity > 0),
  notes         VARCHAR(300),
  line_total    INTEGER GENERATED ALWAYS AS (unit_price * quantity) STORED
);
CREATE INDEX idx_order_items_order   ON order_items(order_id);
CREATE INDEX idx_order_items_product ON order_items(product_id);

-- ---------- PEMBAYARAN (1 pesanan = 1 pembayaran) ----------------------
CREATE TABLE payments (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id      BIGINT         NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  method        payment_method NOT NULL,
  status        payment_status NOT NULL DEFAULT 'Belum Bayar',
  amount        INTEGER        NOT NULL CHECK (amount >= 0),
  cash_received INTEGER        CHECK (cash_received >= 0),
  cash_change   INTEGER        CHECK (cash_change >= 0),
  transfer_ref  VARCHAR(100),
  confirmed_by  BIGINT         REFERENCES staff(id) ON DELETE SET NULL,
  paid_at       TIMESTAMPTZ,
  created_at    TIMESTAMPTZ    NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ    NOT NULL DEFAULT now(),
  CONSTRAINT chk_cash_enough CHECK (cash_received IS NULL OR cash_received >= amount)
);
CREATE INDEX idx_payments_status ON payments(status);

-- ---------- RETUR / REFUND ---------------------------------------------
CREATE TABLE returns (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id        BIGINT        NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  reason_category return_reason NOT NULL,
  reason_details  TEXT,
  refund_amount   INTEGER       NOT NULL CHECK (refund_amount >= 0),
  processed_by    BIGINT        REFERENCES staff(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX idx_returns_order ON returns(order_id);

-- ---------- RIWAYAT PERGERAKAN STOK (audit inventori / modul ERP) ------
CREATE TABLE stock_movements (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  VARCHAR(40)       NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  change_qty  INTEGER           NOT NULL CHECK (change_qty <> 0),   -- negatif = keluar
  qty_after   INTEGER           NOT NULL CHECK (qty_after >= 0),
  reason      stock_move_reason NOT NULL,
  order_id    BIGINT            REFERENCES orders(id) ON DELETE SET NULL,
  staff_id    BIGINT            REFERENCES staff(id)  ON DELETE SET NULL,
  note        TEXT,
  created_at  TIMESTAMPTZ       NOT NULL DEFAULT now()
);
CREATE INDEX idx_stock_mov_product ON stock_movements(product_id, created_at DESC);

-- ---------- KONTEN: PROMO, TESTIMONI, PENGATURAN -----------------------
CREATE TABLE promos (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title         VARCHAR(120) NOT NULL,
  description   VARCHAR(400) NOT NULL,
  code          VARCHAR(30)  UNIQUE,
  discount_text VARCHAR(50),
  valid_until   VARCHAR(60),                      -- teks bebas, sama seperti frontend
  is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE testimonials (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_name VARCHAR(100) NOT NULL,
  comment       VARCHAR(500) NOT NULL,
  rating        SMALLINT     NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
  is_visible    BOOLEAN      NOT NULL DEFAULT TRUE,   -- gabungan status 'Tampilkan' + isApproved
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE settings (
  key         VARCHAR(50) PRIMARY KEY,            -- mis. contact_phone, contact_address
  value       TEXT        NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- TRIGGER updated_at ------------------------------------------
CREATE TRIGGER trg_staff_upd        BEFORE UPDATE ON staff        FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_products_upd     BEFORE UPDATE ON products     FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_stocks_upd       BEFORE UPDATE ON stocks       FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_customers_upd    BEFORE UPDATE ON customers    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_orders_upd       BEFORE UPDATE ON orders       FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_payments_upd     BEFORE UPDATE ON payments     FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_testimonials_upd BEFORE UPDATE ON testimonials FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_settings_upd     BEFORE UPDATE ON settings     FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- VIEW: pengganti CustomerSummary di frontend ------------------
CREATE VIEW v_customer_summary AS
SELECT c.id            AS customer_id,
       c.whatsapp,
       c.name,
       COUNT(o.id)     AS order_count,
       COALESCE(SUM(o.total) FILTER (WHERE p.status = 'Lunas'), 0) AS total_spent,
       MAX(o.created_at) AS last_order_at
FROM customers c
LEFT JOIN orders   o ON o.customer_id = c.id
LEFT JOIN payments p ON p.order_id    = o.id
GROUP BY c.id;

COMMIT;
