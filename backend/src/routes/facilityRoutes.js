const express = require('express');
const facilityController = require('../controllers/facilityController');
const { protect, authorize } = require('../middleware/auth');
const upload = require('../middleware/upload');

const router = express.Router();

router.get('/analytics', protect, authorize('admin'), facilityController.analytics);
router.get('/search', protect, facilityController.list);
router.get('/', protect, facilityController.list);
router.post('/', protect, authorize('admin'), upload.array('images', 5), facilityController.create);
router.get('/:id', protect, facilityController.getById);
router.put('/:id', protect, authorize('admin'), upload.array('images', 5), facilityController.update);
router.delete('/:id', protect, authorize('admin'), facilityController.remove);
router.put('/:id/status', protect, authorize('admin', 'maintenance'), facilityController.status);
router.post('/:id/maintenance', protect, authorize('admin', 'maintenance'), facilityController.addMaintenance);
router.post('/:id/verify-repair', protect, authorize('admin'), facilityController.verifyRepair);

module.exports = router;
