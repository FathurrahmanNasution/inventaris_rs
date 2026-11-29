-- Additive migration. Apply explicitly to the intended database; never at app startup.
-- Tabel sesi stock opname dan item hitung fisiknya (REQ-REP-001 s.d. REQ-REP-003).
-- Struktur disalin dari database Neon produksi; IF NOT EXISTS membuat migrasi ini aman
-- dijalankan ulang di Neon (tidak mengubah apa pun) dan wajib untuk database baru.
BEGIN;
CREATE TABLE IF NOT EXISTS stock_opname (
  opname_id        serial PRIMARY KEY,
  reference_number varchar(100),
  status           varchar(20) NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected')),
  note             varchar(255),
  created_by       integer REFERENCES users(user_id) ON DELETE SET NULL,
  approved_by      integer REFERENCES users(user_id) ON DELETE SET NULL,
  created_at       timestamp DEFAULT CURRENT_TIMESTAMP,
  submitted_at     timestamp,
  approved_at      timestamp
);
CREATE TABLE IF NOT EXISTS stock_opname_items (
  item_id       serial PRIMARY KEY,
  opname_id     integer NOT NULL REFERENCES stock_opname(opname_id) ON DELETE CASCADE,
  medicine_code varchar(50) NOT NULL REFERENCES medicines(medicine_code) ON DELETE RESTRICT,
  system_qty    integer NOT NULL,
  physical_qty  integer CHECK (physical_qty IS NULL OR physical_qty >= 0),
  unit_price    numeric(15,2) NOT NULL DEFAULT 0,
  note          varchar(255),
  UNIQUE (opname_id, medicine_code)
);
CREATE INDEX IF NOT EXISTS idx_opname_items_opname ON stock_opname_items(opname_id);
COMMIT;
