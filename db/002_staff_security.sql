-- Migrasi 002: kolom keamanan login staf. Jalankan SETELAH schema.sql.
BEGIN;

ALTER TABLE staff
  ADD COLUMN IF NOT EXISTS job_title       VARCHAR(60),               -- label jabatan: Barista, Kitchen, dst.
  ADD COLUMN IF NOT EXISTS failed_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until    TIMESTAMPTZ;

ALTER TABLE staff
  ADD CONSTRAINT chk_staff_username_lower CHECK (username = lower(username));

COMMIT;
