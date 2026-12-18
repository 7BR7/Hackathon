const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTimeToMinutes, minutesToTime, hasTimeOverlap } = require('../src/utils/timeUtils');
const {
  ACTIVE_BOOKING_STATUSES,
  calculateNextAvailableSlot,
  withClassroomReservationLock,
} = require('../src/services/bookingService');
const AppError = require('../src/utils/AppError');
const errorHandler = require('../src/middleware/errorHandler');

test('parseTimeToMinutes parses valid HH:mm strings', () => {
  assert.equal(parseTimeToMinutes('09:00'), 540);
  assert.equal(parseTimeToMinutes('17:30'), 1050);
  assert.equal(parseTimeToMinutes('25:00'), null);
  assert.equal(parseTimeToMinutes('invalid'), null);
});

test('minutesToTime formats minutes back to HH:mm', () => {
  assert.equal(minutesToTime(540), '09:00');
  assert.equal(minutesToTime(1050), '17:30');
});

test('hasTimeOverlap detects overlapping bookings and allows adjacent bookings', () => {
  // Existing: 09:00 (540) - 10:00 (600)
  assert.equal(hasTimeOverlap(570, 630, 540, 600), true); // 09:30 - 10:30 overlaps
  assert.equal(hasTimeOverlap(510, 570, 540, 600), true); // 08:30 - 09:30 overlaps
  assert.equal(hasTimeOverlap(600, 660, 540, 600), false); // 10:00 - 11:00 adjacent (allowed)
  assert.equal(hasTimeOverlap(480, 540, 540, 600), false); // 08:00 - 09:00 adjacent (allowed)
});

test('active reservation statuses block overlap; terminal statuses do not', () => {
  assert.deepEqual(ACTIVE_BOOKING_STATUSES, ['PENDING', 'CONFIRMED']);
  const overlap = (start, end) => hasTimeOverlap(600, 660, start, end);
  assert.equal(overlap(600, 660), true);
  assert.equal(overlap(630, 690), true);
  assert.equal(overlap(660, 720), false);
  for (const status of ['CANCELLED', 'REJECTED', 'COMPLETED', 'EXPIRED']) {
    assert.equal(ACTIVE_BOOKING_STATUSES.includes(status), false);
  }
});

test('booking conflicts expose HTTP 409 and the stable error code', () => {
  let response;
  const res = {
    status(code) { response = { status: code }; return this; },
    json(body) { response.body = body; return this; },
  };
  errorHandler(new AppError(
    'This classroom is already booked during the selected time slot.',
    409,
    null,
    'BOOKING_CONFLICT'
  ), {}, res, () => {});

  assert.equal(response.status, 409);
  assert.deepEqual(response.body, {
    success: false,
    message: 'This classroom is already booked during the selected time slot.',
    error: 'BOOKING_CONFLICT',
  });
});

const createFakeClassroomModel = () => {
  const locks = new Map();
  return {
    findOneAndUpdate(filter, update) {
      const key = String(filter._id);
      const current = locks.get(key);
      const now = new Date();
      const available = !current || current.until <= now;
      if (available) {
        locks.set(key, {
          token: update.$set.reservationLockToken,
          until: update.$set.reservationLockUntil,
        });
      }
      return { select: async () => (available ? { _id: key } : null) };
    },
    async updateOne(filter, update) {
      const key = String(filter._id);
      const current = locks.get(key);
      if (!current || current.token !== filter.reservationLockToken) return { matchedCount: 0 };
      if (update.$set) current.until = update.$set.reservationLockUntil;
      if (update.$unset) locks.delete(key);
      return { matchedCount: 1 };
    },
  };
};

test('reservation lock allows exactly one simultaneous overlapping reservation', async () => {
  const classroomModel = createFakeClassroomModel();
  const reservations = [];
  const reserve = (user, classroom, date, start, end) => withClassroomReservationLock(
    classroom,
    async () => {
      if (reservations.some((item) =>
        item.classroom === classroom &&
        item.date === date &&
        ACTIVE_BOOKING_STATUSES.includes(item.status) &&
        hasTimeOverlap(start, end, item.start, item.end)
      )) {
        throw new AppError('This classroom is already booked during the selected time slot.', 409, null, 'BOOKING_CONFLICT');
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
      reservations.push({ user, classroom, date, start, end, status: 'CONFIRMED' });
      return true;
    },
    classroomModel
  );
  const outcomes = await Promise.allSettled([
    reserve('u1', 'room101', '2027-01-15', 600, 660),
    reserve('u2', 'room101', '2027-01-15', 630, 690),
  ]);
  assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter((result) => result.status === 'rejected' && result.reason.statusCode === 409).length, 1);
});

test('reservation lock is scoped per classroom and per booking date', async () => {
  const classroomModel = createFakeClassroomModel();
  const reservations = [];
  const reserve = (classroom, date) => withClassroomReservationLock(
    classroom,
    async () => {
      const conflict = reservations.some((item) =>
        item.classroom === classroom &&
        item.date === date &&
        hasTimeOverlap(600, 660, item.start, item.end)
      );
      if (conflict) throw new AppError('Booking conflict', 409);
      await new Promise((resolve) => setTimeout(resolve, 5));
      reservations.push({ classroom, date, start: 600, end: 660 });
    },
    classroomModel
  );
  await Promise.all([
    reserve('room101', '2027-01-15'),
    reserve('room102', '2027-01-15'),
    reserve('room101', '2027-01-16'),
  ]);
  assert.equal(reservations.length, 3);
});

test('next available slot skips past times and conflicts for today', () => {
  const now = new Date('2026-12-18T06:05:00.000Z'); // 11:35 in Asia/Kolkata
  const bookings = [
    { startMinutes: 720, endMinutes: 780 },
    { startMinutes: 780, endMinutes: 840 },
  ];
  assert.equal(
    calculateNextAvailableSlot(bookings, false, '2026-12-18', now),
    '14:00 - 15:00'
  );
  assert.equal(
    calculateNextAvailableSlot([], false, '2026-12-18', now),
    '12:00 - 13:00'
  );
});

test('next available slot starts at campus opening for future dates and ignores past dates', () => {
  const now = new Date('2026-12-18T06:05:00.000Z');
  assert.equal(calculateNextAvailableSlot([], false, '2026-12-19', now), '08:00 - 09:00');
  assert.equal(calculateNextAvailableSlot([], false, '2026-12-17', now), null);
  assert.equal(calculateNextAvailableSlot([], true, '2026-12-19', now), null);
});
