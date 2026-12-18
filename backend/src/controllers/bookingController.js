const Booking = require('../models/Booking');
const asyncHandler = require('../utils/asyncHandler');
const bookingService = require('../services/bookingService');
const AuditLog = require('../models/AuditLog');
const AppError = require('../utils/AppError');

const searchClassrooms = asyncHandler(async (req, res) => {
  const results = await bookingService.searchAvailableClassrooms(req.query);
  res.json({ success: true, data: results });
});

const listBookings = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.user.role !== 'admin') {
    filter.user = req.user._id;
  } else if (req.query.user) {
    filter.user = req.query.user;
  }
  if (req.query.classroom) filter.classroom = req.query.classroom;
  if (req.query.date) filter.date = req.query.date;
  if (req.query.status) filter.status = req.query.status;

  const bookings = await Booking.find(filter)
    .populate('user', 'name email role')
    .populate({
      path: 'classroom',
      select: 'roomNumber building floor capacity',
      populate: [
        { path: 'building', select: 'name buildingCode' },
        { path: 'floor', select: 'floorNumber floorName' },
      ],
    })
    .sort({ date: -1, startMinutes: -1 })
    .limit(100)
    .lean();

  res.json({ success: true, data: bookings });
});

const createBooking = asyncHandler(async (req, res) => {
  const booking = await bookingService.createBooking({
    user: req.user,
    classroomId: req.body.classroom,
    date: req.body.date,
    startTime: req.body.startTime,
    endTime: req.body.endTime,
    purpose: req.body.purpose,
    capacity: req.body.capacity,
    io: req.app.get('io'),
  });
  res.status(201).json({
    success: true,
    message: booking.status === 'CONFIRMED'
      ? 'Booking confirmed successfully.'
      : 'Booking request submitted for administrator approval.',
    bookingId: booking._id,
    classroomId: booking.classroom?._id || booking.classroom,
    date: booking.date,
    startTime: booking.startTime,
    endTime: booking.endTime,
    status: booking.status,
    data: booking,
  });
});

const cancelBooking = asyncHandler(async (req, res) => {
  const booking = await bookingService.cancelBooking({
    bookingId: req.params.id,
    user: req.user,
    reason: req.body.reason,
    io: req.app.get('io'),
  });
  res.json({ success: true, data: booking });
});

const approveBooking = asyncHandler(async (req, res) => {
  const booking = await bookingService.approveBooking({
    bookingId: req.params.id,
    io: req.app.get('io'),
  });
  await AuditLog.create({
    actor: req.user._id,
    action: 'BOOKING_APPROVED',
    entityType: 'Booking',
    entityId: String(booking._id),
    details: { classroom: String(booking.classroom?._id || booking.classroom), date: booking.date, startTime: booking.startTime, endTime: booking.endTime },
  });
  res.json({ success: true, data: booking });
});

const rejectBooking = asyncHandler(async (req, res) => {
  const booking = await Booking.findById(req.params.id);
  if (!booking) throw new AppError('Booking not found', 404);
  if (booking.status !== 'PENDING') throw new AppError('Only pending bookings can be rejected', 409);
  booking.status = 'REJECTED';
  booking.cancellationReason = req.body.reason || 'Rejected by administrator';
  await booking.save();
  await AuditLog.create({
    actor: req.user._id,
    action: 'BOOKING_REJECTED',
    entityType: 'Booking',
    entityId: String(booking._id),
    details: { classroom: String(booking.classroom), reason: booking.cancellationReason },
  });
  const io = req.app.get('io');
  if (io) {
    io.to(`user:${booking.user}`).emit('booking:rejected', { bookingId: booking._id, reason: booking.cancellationReason });
    io.emit('booking:rejected', { bookingId: booking._id, classroomId: booking.classroom, date: booking.date });
    io.emit('classroom:availabilityChanged', { classroomId: booking.classroom, date: booking.date });
  }
  res.json({ success: true, data: booking });
});

module.exports = { searchClassrooms, listBookings, createBooking, cancelBooking, approveBooking, rejectBooking };
