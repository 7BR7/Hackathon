const express = require('express');
const bookingController = require('../controllers/bookingController');
const { protect, authorize } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { createBookingValidator } = require('../validators/bookingValidator');

const router = express.Router();

router.get('/search-classrooms', protect, bookingController.searchClassrooms);
router.get('/', protect, bookingController.listBookings);
router.post('/', protect, authorize('student', 'faculty', 'admin'), createBookingValidator, validate, bookingController.createBooking);
router.patch('/:id/cancel', protect, bookingController.cancelBooking);
router.patch('/:id/approve', protect, authorize('admin'), bookingController.approveBooking);
router.patch('/:id/reject', protect, authorize('admin'), bookingController.rejectBooking);

module.exports = router;
