// Skema di repositori harus lengkap: setiap tabel yang dipakai kode (src/) wajib dibuat oleh
// tests/fixtures/stock-schema.sql (tabel dasar) atau migrations/*.sql. Mencegah terulangnya
// insiden D-001 (tabel stock_opname hanya ada di Neon, database baru gagal memuat opname).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const migrations = fs.readdirSync(path.join(root, 'migrations')).filter(f => f.endsWith('.sql')).sort();

function sourceFiles(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? sourceFiles(path.join(dir, entry.name)) : entry.name.endsWith('.js') ? [path.join(dir, entry.name)] : []);
}

function createdTables(sql) {
  return [...sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?([a-z_]+)/gi)].map(m => m[1].toLowerCase());
}

// Nama tabel yang muncul setelah FROM/JOIN/INTO/UPDATE di dalam literal string SQL (bukan komentar).
function referencedTables() {
  const found = new Map();
  for (const file of sourceFiles('src')) {
    const code = read(file);
    for (const literal of code.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)) {
      const sql = literal[0];
      const ctes = new Set([...sql.matchAll(/\b(?:WITH|,)\s*([a-z_]+)\s+AS\s*\(/gi)].map(m => m[1].toLowerCase()));
      for (const m of sql.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_]+)/g)) {
        const name = m[1].toLowerCase();
        if (!ctes.has(name)) found.set(name, file);
      }
    }
  }
  return found;
}

test('migrations are numbered in order and wrapped in a transaction', () => {
  assert.deepEqual(migrations, ['001_stock_documents.sql', '002_stock_opname.sql', '003_categories.sql']);
  for (const file of migrations) {
    const sql = read(path.join('migrations', file));
    assert.match(sql, /^BEGIN;$/m, file); assert.match(sql, /^COMMIT;$/m, file);
    assert.doesNotMatch(sql, /CREATE TABLE (?!IF NOT EXISTS)/i, file + ': CREATE TABLE harus IF NOT EXISTS agar aman diulang di Neon');
  }
});

test('every table used by the application is created by the repository schema (D-001)', () => {
  const created = new Set([...createdTables(read('tests/fixtures/stock-schema.sql')),
    ...migrations.flatMap(file => createdTables(read(path.join('migrations', file))))]);
  const used = referencedTables();
  for (const table of ['stock_opname', 'stock_opname_items', 'categories']) assert.ok(used.has(table), table + ' dipakai kode');
  const missing = [...used].filter(([table]) => !created.has(table)).map(([table, file]) => `${table} (${file})`);
  assert.deepEqual(missing, [], 'tabel tanpa CREATE TABLE di repositori');
});

test('stock opname migration matches the columns the report service reads and writes', () => {
  const sql = read('migrations/002_stock_opname.sql');
  for (const column of ['opname_id', 'reference_number', 'status', 'note', 'created_by', 'approved_by', 'created_at', 'submitted_at', 'approved_at',
    'item_id', 'medicine_code', 'system_qty', 'physical_qty', 'unit_price'])
    assert.match(sql, new RegExp('\\b' + column + '\\b'), column);
  assert.match(sql, /CHECK \(status IN \('draft', 'pending_approval', 'approved', 'rejected'\)\)/);
  assert.match(sql, /UNIQUE \(opname_id, medicine_code\)/);
});
