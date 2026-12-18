const Booking = require('../models/Booking');

const expireOverdueBookings = async (io) => {
  const now = new Date();
  try {
    const overdue = await Booking.find({
      status: { $in: ['PENDING', 'CONFIRMED'] },
      endAt: { $lte: now },
    }).select('_id classroom date bookingCode status');

    if (overdue.length === 0) return 0;

    const completed = [];
    const expired = [];
    for (const booking of overdue) {
      const nextStatus = booking.status === 'CONFIRMED' ? 'COMPLETED' : 'EXPIRED';
      const updated = await Booking.findOneAndUpdate(
        { _id: booking._id, status: booking.status, endAt: { $lte: now } },
        {
          $set: nextStatus === 'COMPLETED'
            ? { status: 'COMPLETED', completedAt: now }
            : { status: 'EXPIRED', expiredAt: now },
        },
        { new: true }
      ).select('_id classroom date bookingCode status');
      if (updated) (nextStatus === 'COMPLETED' ? completed : expired).push(updated);
    }

    if (io) {
      const notifiedRooms = new Set();
      for (const b of [...completed, ...expired]) {
        const eventName = b.status === 'COMPLETED' ? 'booking:completed' : 'booking:expired';
        const payload = {
          bookingId: b._id,
          bookingCode: b.bookingCode,
          classroomId: b.classroom,
          date: b.date,
          status: b.status,
        };
        io.emit(eventName, payload);
        const roomKey = `${b.classroom}:${b.date}`;
        if (!notifiedRooms.has(roomKey)) {
          notifiedRooms.add(roomKey);
          io.emit('classroom:availabilityChanged', {
            classroomId: b.classroom,
            date: b.date,
          });
        }
      }
    }

    console.log(`Completed ${completed.length} and expired ${expired.length} overdue booking(s) at ${now.toISOString()}`);
    return completed.length + expired.length;
  } catch (err) {
    console.error('Error expiring overdue bookings:', err.message);
    return 0;
  }
};

const startExpirationScheduler = (io) => {
  // Run immediately at startup to handle server restarts
  expireOverdueBookings(io);

  // Run every 30 seconds
  const intervalMs = 30 * 1000;
  const timer = setInterval(() => {
    expireOverdueBookings(io);
  }, intervalMs);

  return timer;
};

module.exports = { expireOverdueBookings, startExpirationScheduler };
