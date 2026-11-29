const { pool, query } = require('../config/db');
const { writeAuditLog } = require('./auditService');

// Kategori bawaan untuk formulir. Daftar akhir digabung dengan kategori yang sudah
// dipakai di tabel medicines agar data lama tetap bisa difilter dan dipilih.
const CATEGORIES = [
  'Antibiotik', 'Analgesik', 'Antihipertensi', 'Antidiabetik',
  'Antasida', 'Analgesik Injeksi', 'Lainnya'
];
// Satuan farmasi terstandarisasi (REQ-MED-005), sama dengan nilai yang tersimpan di database.
const UNITS = ['Tablet', 'Kapsul', 'Botol', 'Ampul', 'Vial', 'Strip', 'Box'];
const FILTERS = ['aman', 'menipis', 'kritis', 'nonaktif', 'expiring', 'low'];
const MAX_LIMIT = 100;

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function requiredText(value, label, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength)
    fail(`${label} wajib diisi dan maksimal ${maxLength} karakter.`);
  return value.trim();
}

function nonNegativeNumber(value, label, integer = false) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isFinite(number) || number < 0 || (integer && !Number.isInteger(number)))
    fail(`${label} harus berupa angka ${integer ? 'bulat ' : ''}nol atau lebih.`);
  return number;
}

function pageNumber(value, fallback, label) {
  if (value === undefined || value === '') return fallback;
  if (!/^[1-9]\d*$/.test(String(value)) || Number(value) > 100000) fail(`${label} tidak valid.`);
  return Number(value);
}

function searchPattern(value) {
  return '%' + value.trim().replace(/[\\%_]/g, '\\$&') + '%';
}

async function list({ search = '', category = '', filter = '', active, page = '1', limit = '20' } = {}) {
  if (typeof search !== 'string' || search.length > 100) fail('Pencarian tidak valid.');
  if (typeof category !== 'string' || category.length > 100) fail('Kategori tidak valid.');
  if (filter && !FILTERS.includes(filter)) fail('Filter obat tidak valid.');

  const currentPage = pageNumber(page, 1, 'Halaman');
  const pageSize = pageNumber(limit, 20, 'Batas data');
  if (pageSize > MAX_LIMIT) fail(`Batas data maksimal ${MAX_LIMIT}.`);

  const params = [];
  const conditions = [];
  if (search.trim()) {
    params.push(searchPattern(search));
    conditions.push(`(medicine_code ILIKE $${params.length} ESCAPE '\\' OR name ILIKE $${params.length} ESCAPE '\\')`);
  }
  if (category) {
    params.push(category);
    conditions.push(`category = $${params.length}`);
  }
  if (active === '1') conditions.push('is_active');

  if (filter === 'nonaktif') conditions.push('NOT is_active');
  if (filter === 'expiring') conditions.push('is_active AND days IS NOT NULL AND days <= 30');
  if (filter === 'low') conditions.push('is_active AND total_stock <= min_stock');
  if (filter === 'aman') conditions.push('is_active AND total_stock > min_stock');
  if (filter === 'menipis') conditions.push('is_active AND total_stock > min_stock * 0.5 AND total_stock <= min_stock');
  if (filter === 'kritis') conditions.push('is_active AND (total_stock <= 0 OR total_stock <= min_stock * 0.5)');

  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  params.push(pageSize, (currentPage - 1) * pageSize);
  const result = await query(
    `WITH inventory AS (
       SELECT m.medicine_code, m.name, m.category, m.unit, m.price, m.min_stock,
              (m.status = 'aktif') AS is_active,
              COALESCE(SUM(b.current_qty), 0)::int AS total_stock,
              MIN(b.expired_date - CURRENT_DATE) FILTER (WHERE b.current_qty > 0) AS days
       FROM medicines m
       LEFT JOIN medicine_batches b ON b.medicine_code = m.medicine_code
       GROUP BY m.medicine_code, m.name, m.category, m.unit, m.price, m.min_stock, m.status
     )
     SELECT medicine_code, name, category, unit, price, min_stock, total_stock, is_active, days,
            COUNT(*) OVER()::int AS total
     FROM inventory
     ${where}
     ORDER BY name ASC, medicine_code ASC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return {
    data: result.rows.map(row => ({
      medicine_code: row.medicine_code,
      name: row.name,
      category: row.category,
      unit: row.unit,
      price: Number(row.price),
      min_stock: Number(row.min_stock),
      total_stock: Number(row.total_stock),
      is_active: row.is_active,
      days: row.days === null ? null : Number(row.days)
    })),
    total: result.rows.length ? Number(result.rows[0].total) : 0
  };
}

const byName = (a, b) => (a === 'Lainnya') - (b === 'Lainnya') || a.localeCompare(b, 'id');

// Master kategori dari tabel categories (REQ-MED-004) digabung dengan kategori yang dipakai obat,
// urut abjad dengan "Lainnya" di akhir. Bila migrasi 003 belum dijalankan (tabel belum ada),
// daftar jatuh ke kategori bawaan + yang dipakai obat agar halaman tetap berfungsi.
async function categories() {
  const used = (await query('SELECT DISTINCT category FROM medicines ORDER BY category')).rows.map(row => row.category);
  let master = CATEGORIES;
  try {
    master = (await query('SELECT name FROM categories ORDER BY name')).rows.map(row => row.name);
  } catch (error) {
    if (error.code !== '42P01') throw error;
  }
  return [...new Set([...master, ...used])].sort(byName);
}

function categoryName(value, label = 'Nama kategori') {
  return requiredText(value, label, 100).replace(/\s+/g, ' ');
}

async function findCategory(client, name) {
  return (await client.query('SELECT name FROM categories WHERE lower(name) = lower($1)', [name])).rows[0];
}

async function createCategory(body = {}, actorId = null, ipAddress = null) {
  const name = categoryName(body.name);
  return withTransaction(async client => {
    if (await findCategory(client, name)) fail('Kategori sudah ada.', 409);
    await client.query('INSERT INTO categories (name) VALUES ($1)', [name]);
    await writeAuditLog(actorId, ('category_create: name=' + name).slice(0, 100), ipAddress, client);
    return { name };
  });
}

async function renameCategory(oldName, body = {}, actorId = null, ipAddress = null) {
  const current = categoryName(oldName, 'Kategori');
  const name = categoryName(body.name);
  return withTransaction(async client => {
    const existing = await findCategory(client, current);
    if (!existing) fail('Kategori tidak ditemukan.', 404);
    const clash = await findCategory(client, name);
    if (clash && clash.name !== existing.name) fail('Kategori sudah ada.', 409);
    // Hitung obat terdampak sebelum mengganti nama: dengan foreign key ON UPDATE CASCADE obat
    // sudah ikut pindah saat UPDATE categories, sehingga UPDATE kedua (cadangan bila foreign key
    // belum terpasang) bisa mengenai 0 baris.
    const affected = Number((await client.query('SELECT COUNT(*)::int AS n FROM medicines WHERE category = $1', [existing.name])).rows[0].n);
    await client.query('UPDATE categories SET name = $1 WHERE name = $2', [name, existing.name]);
    await client.query('UPDATE medicines SET category = $1 WHERE category = $2', [name, existing.name]);
    await writeAuditLog(actorId, ('category_rename: ' + existing.name + ' -> ' + name).slice(0, 100), ipAddress, client);
    return { name, previous: existing.name, medicines_updated: affected };
  });
}

async function deleteCategory(rawName, actorId = null, ipAddress = null) {
  const name = categoryName(rawName, 'Kategori');
  return withTransaction(async client => {
    const existing = await findCategory(client, name);
    if (!existing) fail('Kategori tidak ditemukan.', 404);
    const used = Number((await client.query('SELECT COUNT(*)::int AS n FROM medicines WHERE category = $1', [existing.name])).rows[0].n);
    if (used > 0) fail(`Kategori masih dipakai oleh ${used} obat. Pindahkan obat tersebut ke kategori lain lebih dulu.`, 409);
    await client.query('DELETE FROM categories WHERE name = $1', [existing.name]);
    await writeAuditLog(actorId, ('category_delete: name=' + existing.name).slice(0, 100), ipAddress, client);
    return { name: existing.name };
  });
}

// Perubahan data obat dan log audit disimpan dalam satu transaksi (REQ-AUTH-007).
async function withTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

async function create(body = {}, actorId = null, ipAddress = null) {
  const medicineCode = requiredText(body.medicine_code, 'Kode obat', 50).toUpperCase();
  const name = requiredText(body.name, 'Nama obat', 255);
  const category = requiredText(body.category, 'Kategori', 100);
  const unit = requiredText(body.unit, 'Satuan', 50);
  if (!(await categories()).includes(category)) fail('Kategori obat tidak tersedia.');
  if (!UNITS.includes(unit)) fail('Satuan obat tidak tersedia.');
  const minStock = nonNegativeNumber(body.min_stock, 'Batas minimum stok', true);
  const price = nonNegativeNumber(body.price, 'Harga satuan');
  try {
    return await withTransaction(async client => {
      const result = await client.query(
        'INSERT INTO medicines (medicine_code, name, category, unit, price, min_stock, status) ' +
        "VALUES ($1, $2, $3, $4, $5, $6, 'aktif') " +
        'RETURNING medicine_code, name, category, unit, price, min_stock, status',
        [medicineCode, name, category, unit, price, minStock]
      );
      const row = result.rows[0];
      await writeAuditLog(actorId, ('medicine_create: code=' + row.medicine_code).slice(0, 100), ipAddress, client);
      return {
        medicine_code: row.medicine_code, name: row.name, category: row.category,
        unit: row.unit, price: Number(row.price), min_stock: Number(row.min_stock),
        total_stock: 0, is_active: true, days: null
      };
    });
  } catch (error) {
    if (error.code === '23505') fail('Kode obat sudah digunakan.', 409);
    throw error;
  }
}

async function setStatus(code, isActive, actorId = null, ipAddress = null) {
  const medicineCode = requiredText(code, 'Kode obat', 50);
  if (typeof isActive !== 'boolean') fail('Status aktif harus berupa boolean.');
  return withTransaction(async client => {
    const result = await client.query(
      "UPDATE medicines SET status = CASE WHEN $1 THEN 'aktif' ELSE 'nonaktif' END " +
      'WHERE medicine_code = $2 RETURNING medicine_code, status',
      [isActive, medicineCode]
    );
    if (!result.rows.length) fail('Obat tidak ditemukan.', 404);
    const row = result.rows[0];
    await writeAuditLog(actorId, ('medicine_status: code=' + row.medicine_code + ' status=' + row.status).slice(0, 100), ipAddress, client);
    return { medicine_code: row.medicine_code, is_active: row.status === 'aktif' };
  });
}

module.exports = {
  CATEGORIES,
  UNITS,
  categories,
  createCategory,
  renameCategory,
  deleteCategory,
  list,
  create,
  setStatus
};