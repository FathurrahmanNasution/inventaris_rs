-- Additive migration. Apply explicitly to the intended database; never at app startup.
-- Master kategori obat yang dapat ditambah, diubah, dan dihapus (REQ-MED-004).
-- Diisi dengan kategori bawaan dan semua kategori yang sudah dipakai obat, lalu
-- medicines.category dikaitkan ke tabel ini: mengganti nama kategori ikut mengubah
-- obatnya (ON UPDATE CASCADE) dan kategori yang masih dipakai tidak bisa dihapus.
BEGIN;
CREATE TABLE IF NOT EXISTS categories (
  name       varchar(100) PRIMARY KEY CHECK (length(btrim(name)) > 0),
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO categories (name)
VALUES ('Antibiotik'), ('Analgesik'), ('Antihipertensi'), ('Antidiabetik'),
       ('Antasida'), ('Analgesik Injeksi'), ('Lainnya')
ON CONFLICT (name) DO NOTHING;
INSERT INTO categories (name)
SELECT DISTINCT category FROM medicines WHERE category IS NOT NULL
ON CONFLICT (name) DO NOTHING;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'medicines_category_fkey') THEN
    ALTER TABLE medicines ADD CONSTRAINT medicines_category_fkey
      FOREIGN KEY (category) REFERENCES categories(name) ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END $$;
COMMIT;
