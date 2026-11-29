const router = require('express').Router();
const controller = require('../controllers/medicineController');
const { authenticateToken, requireRole } = require('../middlewares/authMiddleware');

// Semua peran dapat membaca daftar kategori; mengelola master kategori (REQ-MED-004)
// hanya Kepala Instalasi Farmasi, sama dengan hak menambah obat (REQ-MED-007).
router.use(authenticateToken);
router.get('/', controller.categories);
router.post('/', requireRole('kepala_farmasi'), controller.createCategory);
router.patch('/:name', requireRole('kepala_farmasi'), controller.renameCategory);
router.delete('/:name', requireRole('kepala_farmasi'), controller.deleteCategory);

module.exports = router;
