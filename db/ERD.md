# ERD Thela's Cafe (PostgreSQL)

```mermaid
erDiagram
  CATEGORIES ||--o{ PRODUCTS : "mengelompokkan"
  PRODUCTS ||--|{ PRODUCT_VARIANTS : "punya varian"
  PRODUCTS ||--o| STOCKS : "stok saat ini"
  PRODUCTS ||--o{ STOCK_MOVEMENTS : "riwayat stok"
  PRODUCTS ||--o{ ORDER_ITEMS : "terjual sebagai"
  CUSTOMERS |o--o{ ORDERS : "memesan"
  ORDERS ||--|{ ORDER_ITEMS : "berisi"
  ORDERS ||--|| PAYMENTS : "dibayar lewat"
  ORDERS ||--o{ RETURNS : "dapat diretur"
  ORDERS |o--o{ STOCK_MOVEMENTS : "memicu"
  STAFF |o--o{ ORDERS : "input manual"
  STAFF |o--o{ PAYMENTS : "konfirmasi"
  STAFF |o--o{ RETURNS : "memproses"
  STAFF |o--o{ STOCK_MOVEMENTS : "penyesuaian"

    STAFF {
    bigint id PK
    varchar name
    varchar username UK
    staff_role role
    text pin_hash
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
    varchar job_title
    int failed_attempts
    timestamptz locked_until
  }
  CATEGORIES {
    int id PK
    varchar name UK
    int sort_order
  }
  PRODUCTS {
    varchar id PK
    int category_id FK
    varchar name
    text description
    text image_url
    boolean is_available
  }
  PRODUCT_VARIANTS {
    bigint id PK
    varchar product_id FK
    varchar name
    int price
  }
  STOCKS {
    varchar product_id PK
    int quantity
    timestamptz updated_at
  }
  STOCK_MOVEMENTS {
    bigint id PK
    varchar product_id FK
    int change_qty
    int qty_after
    stock_move_reason reason
    bigint order_id FK
    bigint staff_id FK
  }
  CUSTOMERS {
    bigint id PK
    varchar whatsapp UK
    varchar name
  }
  ORDERS {
    bigint id PK
    varchar order_number UK
    bigint customer_id FK
    order_type order_type
    varchar table_number
    order_status status
    int subtotal
    int service_fee
    int total
    bigint created_by FK
    timestamptz created_at
  }
  ORDER_ITEMS {
    bigint id PK
    bigint order_id FK
    varchar product_id FK
    varchar product_name
    varchar variant_name
    int unit_price
    int quantity
    varchar notes
    int line_total
  }
  PAYMENTS {
    bigint id PK
    bigint order_id FK
    payment_method method
    payment_status status
    int amount
    int cash_received
    int cash_change
    varchar transfer_ref
    bigint confirmed_by FK
    timestamptz paid_at
  }
  RETURNS {
    bigint id PK
    bigint order_id FK
    return_reason reason_category
    text reason_details
    int refund_amount
    bigint processed_by FK
  }
  PROMOS {
    bigint id PK
    varchar title
    varchar code UK
    varchar discount_text
    boolean is_active
  }
  TESTIMONIALS {
    bigint id PK
    varchar customer_name
    varchar comment
    smallint rating
    boolean is_visible
  }
  SETTINGS {
    varchar key PK
    text value
  }
```

## Keputusan desain

| Keputusan | Alasan |
|---|---|
| `order_items` menyimpan snapshot nama, varian, dan harga | Harga menu bisa berubah, riwayat pesanan tidak boleh ikut berubah |
| `payments` dipisah dari `orders` (1:1) | Modul pembayaran jelas untuk ERP; menampung uang diterima, kembalian, dan referensi transfer |
| `stock_movements` ditambahkan | Setiap perubahan stok tercatat (siapa, kapan, kenapa), dasar modul inventori dan laporan |
| `customers` dibuat dari nomor WhatsApp | Menggantikan `CustomerSummary` yang dihitung di frontend; statistik lewat view `v_customer_summary` |
| Testimoni memakai satu kolom `is_visible` | `status` dan `isApproved` di Firestore menyimpan hal yang sama |
| `staff.pin_hash` (bcrypt) | PIN tidak pernah disimpan atau dikirim ke frontend |
| Penguncian akun staf | `failed_attempts` dan `locked_until` (migrasi 002): 5 kali salah mengunci akun 15 menit, direset saat login berhasil |
| Username huruf kecil | Constraint `chk_staff_username_lower` mencegah username ganda yang hanya beda huruf besar |
| `product_variants` terpisah | Satu produk bisa punya 1 sampai 4 varian dengan harga berbeda |
