const express = require('express');
const { protect, authorize } = require('../middleware/auth');
const aiController = require('../controllers/aiController');
const upload = require('../middleware/upload');

const router = express.Router();

router.post('/command', protect, authorize('admin'), aiController.command);
router.post('/vision', protect, upload.array('photos', 5), aiController.vision);
router.post('/predictive-maintenance', protect, authorize('admin'), aiController.predictiveMaintenance);
router.post('/monitor', protect, authorize('admin'), aiController.monitor);
router.post('/booking-intent', protect, aiController.bookingIntent);
router.get('/maintenance-summary', protect, authorize('admin', 'maintenance'), aiController.maintenanceSummary);
router.post('/safety-review', protect, authorize('admin', 'maintenance'), aiController.safetyEvaluate);
router.post('/staff-recommendations', protect, authorize('admin'), aiController.staffRecommendations);
router.post('/staff-approval', protect, authorize('admin'), aiController.approveStaffAssignment);

module.exports = router;
