const crypto = require('crypto');
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const Classroom = require('../models/Classroom');
const FacilityAsset = require('../models/FacilityAsset');
const Notification = require('../models/Notification');
const AppError = require('../utils/AppError');
const {
  parseTimeToMinutes,
  minutesToTime,
  hasTimeOverlap,
  kolkataDateTimeToUTC,
  getCurrentKolkataDateStr,
} = require('../utils/timeUtils');

const ACTIVE_BOOKING_STATUSES = ['PENDING', 'CONFIRMED'];
const CAMPUS_OPEN_MINUTES = 8 * 60;
const CAMPUS_CLOSE_MINUTES = 18 * 60;
const RESERVATION_LOCK_TTL_MS = 60 * 1000;
const RESERVATION_LOCK_WAIT_MS = 30 * 1000;
const RESERVATION_LOCK_RENEW_MS = 10 * 1000;

const isValidBookingDate = (date) => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
};

const findBookingConflict = ({ classroomId, date, startMinutes, endMinutes, excludeBookingId }) => Booking.findOne({
  classroom: classroomId,
  date,
  status: { $in: ACTIVE_BOOKING_STATUSES },
  endAt: { $gt: new Date() },
  startMinutes: { $lt: endMinutes },
  endMinutes: { $gt: startMinutes },
  ...(excludeBookingId ? { _id: { $ne: excludeBookingId } } : {}),
}).select('startTime endTime');

const acquireReservationLock = async (classroomId, classroomModel = Classroom) => {
  const token = crypto.randomBytes(24).toString('hex');
  const deadline = Date.now() + RESERVATION_LOCK_WAIT_MS;
  while (Date.now() < deadline) {
    const now = new Date();
    const lock = await classroomModel.findOneAndUpdate(
      {
        _id: classroomId,
        $or: [
          { reservationLockToken: null },
          { reservationLockUntil: null },
          { reservationLockUntil: { $lte: now } },
        ],
      },
      {
        $set: {
          reservationLockToken: token,
          reservationLockUntil: new Date(now.getTime() + RESERVATION_LOCK_TTL_MS),
        },
      },
      { new: true }
    ).select('_id');
    if (lock) return token;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new AppError('Classroom booking is busy. Please retry shortly.', 503);
};

const withClassroomReservationLock = async (classroomId, operation, classroomModel = Classroom) => {
  const token = await acquireReservationLock(classroomId, classroomModel);
  let lockLost = false;
  const renew = async () => {
    if (lockLost) throw new AppError('Classroom reservation lock was lost. Please retry.', 503);
    try {
      const result = await classroomModel.updateOne(
        { _id: classroomId, reservationLockToken: token },
        { $set: { reservationLockUntil: new Date(Date.now() + RESERVATION_LOCK_TTL_MS) } }
      );
      if (result.matchedCount !== 1) {
        lockLost = true;
        throw new AppError('Classroom reservation lock was lost. Please retry.', 503);
      }
    } catch (error) {
      lockLost = true;
      throw error;
    }
  };
  const timer = setInterval(() => {
    renew().catch((error) => console.error('Could not renew classroom reservation lock:', error.message));
  }, RESERVATION_LOCK_RENEW_MS);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    await renew();
    return await operation(renew);
  } finally {
    clearInterval(timer);
    await classroomModel.updateOne(
      { _id: classroomId, reservationLockToken: token },
      { $unset: { reservationLockToken: 1, reservationLockUntil: 1 } }
    );
  }
};

const bookingConflictError = () => new AppError(
  'This classroom is already booked during the selected time slot.',
  409,
  null,
  'BOOKING_CONFLICT'
);

const calculateNextAvailableSlot = (roomBookings, isBlocked, targetDate, now = new Date()) => {
  const today = getCurrentKolkataDateStr(now);
  if (isBlocked || targetDate < today) return null;

  let firstStart = 480;
  if (targetDate === today) {
    const [hour, minute] = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(now).split(':').map(Number);
    firstStart = Math.max(480, Math.ceil((hour * 60 + minute) / 60) * 60);
  }
  for (let start = firstStart; start <= 1020; start += 60) {
    const hasConflict = roomBookings.some((booking) =>
      hasTimeOverlap(start, start + 60, booking.startMinutes, booking.endMinutes)
    );
    if (!hasConflict) return `${minutesToTime(start)} - ${minutesToTime(start + 60)}`;
  }
  return null;
};

const searchAvailableClassrooms = async (query) => {
  const { department, building, floor, capacity, facilities, inventoryFacilities, date, startTime, endTime } = query;

  const filter = { isActive: true };
  if (department) filter.department = department;
  if (building) filter.building = building;
  if (floor) filter.floor = floor;
  if (capacity) filter.capacity = { $gte: Number(capacity) };
  if (facilities) {
    const list = Array.isArray(facilities) ? facilities : String(facilities).split(',');
    const cleaned = list.map((f) => f.trim()).filter(Boolean);
    if (cleaned.length > 0) filter.facilities = { $all: cleaned };
  }

  const classrooms = await Classroom.find(filter)
    .populate('building', 'name buildingCode')
    .populate('floor', 'floorNumber floorName')
    .populate('department', 'name shortName departmentCode')
    .sort({ roomNumber: 1 })
    .lean();
  const requiredInventory = (Array.isArray(inventoryFacilities) ? inventoryFacilities : String(inventoryFacilities || '').split(','))
    .map((item) => item.trim().toLowerCase()).filter(Boolean);
  if (requiredInventory.length) {
    const aliases = {
      ac: ['ac', 'air conditioner', 'air conditioning'],
      'air conditioner': ['ac', 'air conditioner', 'air conditioning'],
      projector: ['projector', 'projectors'],
      'smart board': ['smart board', 'smartboard'],
      smartboard: ['smart board', 'smartboard'],
    };
    const inventory = await FacilityAsset.find({
      classroom: { $in: classrooms.map((room) => room._id) },
      isActive: true,
      status: 'OPERATIONAL',
      operationalQuantity: { $gt: 0 },
    }).select('classroom facilityName category').lean();
    const matchesByRoom = new Map();
    for (const asset of inventory) {
      const roomId = String(asset.classroom);
      if (!matchesByRoom.has(roomId)) matchesByRoom.set(roomId, []);
      matchesByRoom.get(roomId).push(`${asset.facilityName} ${asset.category}`.toLowerCase());
    }
    const eligible = classrooms.filter((room) => {
      const names = matchesByRoom.get(String(room._id)) || [];
      return requiredInventory.every((required) => {
        const terms = aliases[required] || [required];
        return names.some((name) => terms.some((term) => name.includes(term)));
      });
    });
    classrooms.splice(0, classrooms.length, ...eligible);
  }

  const targetDate = date || getCurrentKolkataDateStr();
  const reqStart = startTime ? parseTimeToMinutes(startTime) : null;
  const reqEnd = endTime ? parseTimeToMinutes(endTime) : null;

  if ((startTime && reqStart === null) || (endTime && reqEnd === null)) {
    throw new AppError('Invalid startTime or endTime format (expected HH:mm)', 400);
  }
  if ((reqStart !== null && reqStart < CAMPUS_OPEN_MINUTES) ||
      (reqEnd !== null && reqEnd > CAMPUS_CLOSE_MINUTES)) {
    throw new AppError('Bookings are only available between 08:00 and 18:00 Asia/Kolkata time.', 400);
  }
  if (reqStart !== null && reqEnd !== null && reqStart >= reqEnd) {
    throw new AppError('endTime must be after startTime', 400);
  }

  const bookings = await Booking.find({
    classroom: { $in: classrooms.map((c) => c._id) },
    date: targetDate,
    status: { $in: ACTIVE_BOOKING_STATUSES },
    endAt: { $gt: new Date() },
  })
    .sort({ startMinutes: 1 })
    .lean();

  const bookingsByRoom = new Map();
  for (const b of bookings) {
    const key = String(b.classroom);
    if (!bookingsByRoom.has(key)) bookingsByRoom.set(key, []);
    bookingsByRoom.get(key).push(b);
  }

  const now = new Date();
  return classrooms.map((room) => {
    const roomBookings = bookingsByRoom.get(String(room._id)) || [];
    const isBlocked = room.status === 'under_maintenance' || room.status === 'restricted';

    const hasActiveNow = targetDate === getCurrentKolkataDateStr() && roomBookings.some(
      (b) => b.startAt && b.endAt && new Date(b.startAt) <= now && now < new Date(b.endAt)
    );

    let isAvailableForSlot = !isBlocked;
    if (!isBlocked && reqStart !== null && reqEnd !== null) {
      isAvailableForSlot = !roomBookings.some((b) =>
        hasTimeOverlap(reqStart, reqEnd, b.startMinutes, b.endMinutes)
      );
    }

    let liveStatus = 'AVAILABLE';
    if (isBlocked) {
      liveStatus = room.status.toUpperCase();
    } else if (hasActiveNow) {
      liveStatus = 'ACTIVE';
    } else if (!isAvailableForSlot) {
      liveStatus = 'BOOKED';
    }

    const nextAvailableSlot = calculateNextAvailableSlot(roomBookings, isBlocked, targetDate, now);

    return {
      ...room,
      isAvailableForSlot,
      liveStatus,
      nextAvailableSlot,
      bookingsCountToday: roomBookings.length,
    };
  });
};

const validateBookingRequest = ({ date, startTime, endTime }) => {
  if (!isValidBookingDate(date)) {
    throw new AppError('Booking date must be a valid date in YYYY-MM-DD format.', 400);
  }
  const startMinutes = parseTimeToMinutes(startTime);
  const endMinutes = parseTimeToMinutes(endTime);

  if (startMinutes === null || endMinutes === null) {
    throw new AppError('Invalid time format. Use HH:mm (24-hour).', 400);
  }
  if (startMinutes >= endMinutes) {
    throw new AppError('End time must be strictly after start time.', 400);
  }
  if (startMinutes < CAMPUS_OPEN_MINUTES || endMinutes > CAMPUS_CLOSE_MINUTES) {
    throw new AppError('Bookings are only available between 08:00 and 18:00 Asia/Kolkata time.', 400);
  }
  if (date < getCurrentKolkataDateStr()) {
    throw new AppError('Booking date cannot be in the past.', 400);
  }

  const startAt = kolkataDateTimeToUTC(date, startTime);
  const endAt = kolkataDateTimeToUTC(date, endTime);
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()) || startAt <= new Date() || endAt <= startAt) {
    throw new AppError('Booking start time must be in the future and end after start.', 400);
  }
  return { startMinutes, endMinutes, startAt, endAt };
};

const validateClassroomForBooking = (classroom, requestedCapacity) => {
  if (!classroom || !classroom.isActive) {
    throw new AppError('Classroom not found or inactive', 404);
  }
  if (classroom.status === 'under_maintenance' || classroom.status === 'restricted') {
    throw new AppError(`Classroom is currently ${classroom.status.replace('_', ' ')} and cannot be booked`, 409);
  }
  if (requestedCapacity !== undefined) {
    const capacity = Number(requestedCapacity);
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new AppError('Requested capacity must be a positive whole number.', 400);
    }
    if (capacity > classroom.capacity) {
      throw new AppError('Requested capacity exceeds classroom capacity.', 400);
    }
  }
};

const createBooking = async ({ user, classroomId, date, startTime, endTime, purpose, capacity, io }) => {
  const { startMinutes, endMinutes, startAt, endAt } = validateBookingRequest({ date, startTime, endTime });
  const isConfirmedImmediately = ['admin', 'student'].includes(user.role);
  const existingClassroom = await Classroom.findById(classroomId).select('_id isActive status');
  if (!existingClassroom || !existingClassroom.isActive) {
    throw new AppError('Classroom not found or inactive', 404);
  }

  const createdBooking = await withClassroomReservationLock(classroomId, async (assertLockOwned) => {
    const classroom = await Classroom.findById(classroomId);
    validateClassroomForBooking(classroom, capacity);
    await assertLockOwned();
    const conflict = await findBookingConflict({
      classroomId: classroom._id,
      date,
      startMinutes,
      endMinutes,
    });
    if (conflict) throw bookingConflictError();

    await assertLockOwned();
    const bookingCode = `BK-${date.replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    return Booking.create({
      bookingCode,
      user: user._id,
      classroom: classroom._id,
      department: classroom.department || user.department || null,
      date,
      startTime,
      endTime,
      startMinutes,
      endMinutes,
      startAt,
      endAt,
      purpose,
      status: isConfirmedImmediately ? 'CONFIRMED' : 'PENDING',
    });
  });

  const populated = await Booking.findById(createdBooking._id)
    .populate('user', 'name email role')
    .populate({
      path: 'classroom',
      select: 'roomNumber building floor capacity',
      populate: [
        { path: 'building', select: 'name buildingCode' },
        { path: 'floor', select: 'floorNumber floorName' },
      ],
    });

  await Notification.create({
    recipient: user._id,
    title: createdBooking.status === 'CONFIRMED' ? 'Booking Confirmed' : 'Booking Awaiting Approval',
    message: createdBooking.status === 'CONFIRMED'
      ? `Room ${populated.classroom.roomNumber} booked for ${date} (${startTime} - ${endTime}).`
      : `Room ${populated.classroom.roomNumber} request for ${date} (${startTime} - ${endTime}) is awaiting administrator approval.`,
    type: 'booking',
    link: '/bookings',
  });

  if (io) {
    io.emit(createdBooking.status === 'CONFIRMED' ? 'booking:created' : 'booking:pending', { booking: populated });
    if (createdBooking.status === 'PENDING') io.to('role:admin').emit('booking:approvalRequired', { booking: populated });
    io.emit('classroom:availabilityChanged', { classroomId: populated.classroom._id, date });
  }

  return populated;
};

const approveBooking = async ({ bookingId, io }) => {
  const existing = await Booking.findById(bookingId).select('_id classroom');
  if (!existing) throw new AppError('Booking not found', 404);
  const approvedBooking = await withClassroomReservationLock(existing.classroom, async (assertLockOwned) => {
    const booking = await Booking.findById(bookingId);
    if (!booking) throw new AppError('Booking not found', 404);
    if (booking.status !== 'PENDING') throw new AppError('Only pending bookings can be approved', 409);
    if (booking.endAt <= new Date() || booking.date < getCurrentKolkataDateStr()) {
      booking.status = 'EXPIRED';
      booking.expiredAt = new Date();
      await booking.save();
      throw new AppError('This booking has already expired and cannot be approved.', 409);
    }
    const classroom = await Classroom.findById(booking.classroom);
    validateClassroomForBooking(classroom);
    await assertLockOwned();
    const conflict = await findBookingConflict({
      classroomId: booking.classroom,
      date: booking.date,
      startMinutes: booking.startMinutes,
      endMinutes: booking.endMinutes,
      excludeBookingId: booking._id,
    });
    if (conflict) throw bookingConflictError();
    await assertLockOwned();
    booking.status = 'CONFIRMED';
    await booking.save();
    return booking;
  });
  const populated = await Booking.findById(approvedBooking._id)
    .populate('user', 'name email role')
    .populate('classroom', 'roomNumber');
  if (io) {
    io.to(`user:${approvedBooking.user}`).emit('booking:approved', { bookingId: approvedBooking._id });
    io.emit('booking:created', { bookingId: approvedBooking._id, classroomId: approvedBooking.classroom });
    io.emit('classroom:availabilityChanged', { classroomId: approvedBooking.classroom, date: approvedBooking.date });
  }
  return populated;
};

const cancelBooking = async ({ bookingId, user, reason = '', io }) => {
  const existing = await Booking.findById(bookingId).select('_id classroom');
  if (!existing) throw new AppError('Booking not found', 404);
  const booking = await withClassroomReservationLock(existing.classroom, async (assertLockOwned) => {
    const current = await Booking.findById(bookingId);
    if (!current) throw new AppError('Booking not found', 404);
    if (user.role !== 'admin' && String(current.user) !== String(user._id)) {
      throw new AppError('You can only cancel your own bookings', 403);
    }
    if (!ACTIVE_BOOKING_STATUSES.includes(current.status) || current.endAt <= new Date()) {
      throw new AppError('Only active bookings can be cancelled.', 409);
    }
    await assertLockOwned();
    const now = new Date();
    const cancelled = await Booking.findOneAndUpdate(
      { _id: bookingId, status: { $in: ACTIVE_BOOKING_STATUSES }, endAt: { $gt: now } },
      { $set: { status: 'CANCELLED', cancellationReason: reason, cancelledAt: now } },
      { new: true, runValidators: true }
    );
    if (!cancelled) throw new AppError('Only active bookings can be cancelled.', 409);
    return cancelled;
  });

  if (io) {
    io.emit('booking:cancelled', { bookingId: booking._id, classroomId: booking.classroom, date: booking.date });
    io.emit('classroom:availabilityChanged', { classroomId: booking.classroom, date: booking.date });
  }

  return booking;
};

module.exports = {
  searchAvailableClassrooms,
  createBooking,
  approveBooking,
  cancelBooking,
  calculateNextAvailableSlot,
  findBookingConflict,
  isValidBookingDate,
  withClassroomReservationLock,
  ACTIVE_BOOKING_STATUSES,
};
