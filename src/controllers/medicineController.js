const service = require('../services/medicineService');

async function list(req, res) {
  res.json({ success: true, data: await service.list(req.query) });
}

async function create(req, res) {
  const data = await service.create(req.body, req.user.user_id, req.ip);
  res.status(201).json({ success: true, message: 'Obat berhasil disimpan.', data });
}

async function setStatus(req, res) {
  const data = await service.setStatus(req.params.code, req.body?.is_active, req.user.user_id, req.ip);
  res.json({ success: true, message: 'Status obat berhasil diperbarui.', data });
}

async function categories(req, res) {
  res.json({ success: true, data: (await service.categories()).map(name => ({ name })) });
}

async function createCategory(req, res) {
  const data = await service.createCategory(req.body, req.user.user_id, req.ip);
  res.status(201).json({ success: true, message: 'Kategori berhasil ditambahkan.', data });
}

async function renameCategory(req, res) {
  const data = await service.renameCategory(req.params.name, req.body, req.user.user_id, req.ip);
  res.json({ success: true, message: 'Kategori berhasil diubah.', data });
}

async function deleteCategory(req, res) {
  const data = await service.deleteCategory(req.params.name, req.user.user_id, req.ip);
  res.json({ success: true, message: 'Kategori berhasil dihapus.', data });
}

module.exports = { list, create, setStatus, categories, createCategory, renameCategory, deleteCategory };
