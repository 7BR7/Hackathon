const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const http = require('http');
const Booking = require('../src/models/Booking');
const Classroom = require('../src/models/Classroom');
const Notification = require('../src/models/Notification');
require('../src/models/User');
require('../src/models/Building');
require('../src/models/Floor');
require('../src/models/Department');
const User = require('../src/models/User');
const app = require('../src/app');
const bookingService = require('../src/services/bookingService');
const { expireOverdueBookings } = require('../src/services/bookingExpirationService');
const { getCurrentKolkataDateStr, kolkataDateTimeToUTC } = require('../src/utils/timeUtils');

const enabled = process.env.RUN_BOOKING_DB_TESTS === 'true';

test('MongoDB booking conflict and concurrency scenarios', { skip: !enabled }, async () => {
  require('dotenv').config();
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/campusiq';
  const dbName = `campusiq_booking_test_${process.pid}_${crypto.randomBytes(3).toString('hex')}`;
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 5000 });
  try {
    await Promise.all([Booking.init(), Classroom.init(), Notification.init(), User.init()]);
    const makeClassroom = async () => Classroom.create({
      roomNumber: `TEST-${crypto.randomBytes(4).toString('hex')}`,
      building: new mongoose.Types.ObjectId(),
      floor: new mongoose.Types.ObjectId(),
      capacity: 50,
      isActive: true,
      status: 'available',
    });
    const campusDate = (offsetDays) => {
      const base = new Date(`${getCurrentKolkataDateStr()}T00:00:00Z`);
      base.setUTCDate(base.getUTCDate() + offsetDays);
      return base.toISOString().slice(0, 10);
    };
    const date1 = campusDate(2);
    const date2 = campusDate(3);
    let userNo = 0;
    const user = (role = 'student') => ({ _id: new mongoose.Types.ObjectId(), role, department: null, name: `Test ${++userNo}` });
    const book = (classroom, date, startTime, endTime, role = 'student') => bookingService.createBooking({
      user: user(role),
      classroomId: classroom._id,
      date,
      startTime,
      endTime,
      purpose: 'Automated booking conflict test',
    });
    const assertConflict = async (promise) => {
      await assert.rejects(promise, (error) => error.statusCode === 409 && error.errorCode === 'BOOKING_CONFLICT');
    };

    const exactRoom = await makeClassroom();
    await book(exactRoom, date1, '10:00', '11:00', 'admin');
    await assertConflict(book(exactRoom, date1, '10:00', '11:00', 'faculty'));

    const overlapRoom = await makeClassroom();
    await book(overlapRoom, date1, '10:00', '11:00');
    await assertConflict(book(overlapRoom, date1, '10:30', '11:30'));

    const adjacentRoom = await makeClassroom();
    await book(adjacentRoom, date1, '10:00', '11:00');
    await book(adjacentRoom, date1, '11:00', '12:00');

    const cancelledRoom = await makeClassroom();
    const cancelled = await book(cancelledRoom, date1, '10:00', '11:00');
    await Booking.updateOne({ _id: cancelled._id }, { $set: { status: 'CANCELLED' } });
    await book(cancelledRoom, date1, '10:00', '11:00');

    const completedRoom = await makeClassroom();
    const completed = await book(completedRoom, date1, '10:00', '11:00');
    await Booking.updateOne({ _id: completed._id }, { $set: { status: 'COMPLETED' } });
    await book(completedRoom, date1, '10:00', '11:00');

    const approvalRoom = await makeClassroom();
    const makePendingRecord = (startTime, endTime) => {
      const startMinutes = Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3));
      const endMinutes = Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3));
      return Booking.create({
        bookingCode: `BK-PENDING-${crypto.randomBytes(4).toString('hex')}`,
        user: new mongoose.Types.ObjectId(),
        classroom: approvalRoom._id,
        date: date1,
        startTime,
        endTime,
        startMinutes,
        endMinutes,
        startAt: kolkataDateTimeToUTC(date1, startTime),
        endAt: kolkataDateTimeToUTC(date1, endTime),
        purpose: 'Legacy overlapping pending booking',
        status: 'PENDING',
      });
    };
    const firstPending = await makePendingRecord('10:00', '11:00');
    await makePendingRecord('10:30', '11:30');
    await assertConflict(bookingService.approveBooking({ bookingId: firstPending._id }));
    assert.equal((await Booking.findById(firstPending._id)).status, 'PENDING');

    const raceRoom = await makeClassroom();
    const race = await Promise.allSettled([
      book(raceRoom, date1, '10:00', '11:00', 'admin'),
      book(raceRoom, date1, '10:30', '11:30', 'student'),
    ]);
    assert.equal(race.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(race.filter((result) => result.status === 'rejected' && result.reason.errorCode === 'BOOKING_CONFLICT').length, 1);

    const differentRooms = await Promise.all([
      makeClassroom(),
      makeClassroom(),
    ]);
    await Promise.all(differentRooms.map((classroom) => book(classroom, date1, '10:00', '11:00')));

    const differentDateRoom = await makeClassroom();
    await Promise.all([
      book(differentDateRoom, date1, '10:00', '11:00'),
      book(differentDateRoom, date2, '10:00', '11:00'),
    ]);

    const cancellationRoom = await makeClassroom();
    const cancellationOwner = user('faculty');
    const cancellationBooking = await bookingService.createBooking({
      user: cancellationOwner,
      classroomId: cancellationRoom._id,
      date: date1,
      startTime: '10:00',
      endTime: '11:00',
      purpose: 'Cancellation test',
    });
    const socketEvents = [];
    const cancellationResult = await bookingService.cancelBooking({
      bookingId: cancellationBooking._id,
      user: cancellationOwner,
      reason: 'Automated test',
      io: { emit: (name) => socketEvents.push(name) },
    });
    assert.equal(cancellationResult.status, 'CANCELLED');
    assert.ok(socketEvents.includes('booking:cancelled'));
    assert.ok(socketEvents.includes('classroom:availabilityChanged'));
    await book(cancellationRoom, date1, '10:00', '11:00');

    const expiryRoom = await makeClassroom();
    const expiredRecord = await Booking.create({
      bookingCode: `BK-EXPIRE-${crypto.randomBytes(4).toString('hex')}`,
      user: new mongoose.Types.ObjectId(),
      classroom: expiryRoom._id,
      date: campusDate(-1),
      startTime: '10:00',
      endTime: '11:00',
      startMinutes: 600,
      endMinutes: 660,
      startAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      endAt: new Date(Date.now() - 60 * 60 * 1000),
      purpose: 'Expiry test',
      status: 'CONFIRMED',
    });
    const expiryEvents = [];
    assert.equal(await expireOverdueBookings({ emit: (name) => expiryEvents.push(name) }), 1);
    assert.equal((await Booking.findById(expiredRecord._id)).status, 'COMPLETED');
    assert.ok(expiryEvents.includes('booking:completed'));
    assert.ok(expiryEvents.includes('classroom:availabilityChanged'));

    const adminId = new mongoose.Types.ObjectId();
    const studentId = new mongoose.Types.ObjectId();
    await User.collection.insertMany([
      { _id: adminId, name: 'Booking Test Admin', email: `admin-${adminId}@test.invalid`, role: 'admin', isActive: true },
      { _id: studentId, name: 'Booking Test Student', email: `student-${studentId}@test.invalid`, role: 'student', isActive: true },
    ]);
    const httpRoom = await makeClassroom();
    const apiSocketEvents = [];
    app.set('io', {
      emit: (name) => apiSocketEvents.push(name),
      to: () => ({ emit: (name) => apiSocketEvents.push(name) }),
    });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const baseUrl = `http://127.0.0.1:${server.address().port}/api/bookings`;
      const request = (id, role, classroomId, date, startTime, endTime) => fetch(baseUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${jwt.sign({ id, role }, process.env.JWT_SECRET || 'dev_secret_change_me')}`,
        },
        body: JSON.stringify({
          classroom: String(classroomId),
          date,
          startTime,
          endTime,
          purpose: 'HTTP conflict integration test',
        }),
      });
      const httpDate = campusDate(4);
      const created = await request(adminId, 'admin', httpRoom._id, httpDate, '10:00', '11:00');
      assert.equal(created.status, 201);
      const createdBody = await created.json();
      assert.equal(createdBody.status, 'CONFIRMED');
      assert.equal(createdBody.message, 'Booking confirmed successfully.');
      assert.ok(createdBody.bookingId);
      assert.equal(createdBody.classroomId, String(httpRoom._id));
      const conflict = await request(studentId, 'student', httpRoom._id, httpDate, '10:00', '11:00');
      assert.equal(conflict.status, 409);
      assert.deepEqual(await conflict.json(), {
        success: false,
        message: 'This classroom is already booked during the selected time slot.',
        error: 'BOOKING_CONFLICT',
      });
      const studentRoom = await makeClassroom();
      apiSocketEvents.length = 0;
      const studentBooking = await request(studentId, 'student', studentRoom._id, httpDate, '14:00', '15:00');
      assert.equal(studentBooking.status, 201);
      const studentBookingBody = await studentBooking.json();
      assert.equal(studentBookingBody.status, 'CONFIRMED');
      assert.equal(studentBookingBody.message, 'Booking confirmed successfully.');
      assert.ok(apiSocketEvents.includes('booking:created'));
      assert.equal(apiSocketEvents.includes('booking:pending'), false);
      assert.equal(apiSocketEvents.includes('booking:approvalRequired'), false);
      const httpRaceRoom = await makeClassroom();
      const simultaneous = await Promise.all([
        request(adminId, 'admin', httpRaceRoom._id, httpDate, '12:00', '13:00'),
        request(studentId, 'student', httpRaceRoom._id, httpDate, '12:30', '13:30'),
      ]);
      assert.deepEqual(simultaneous.map((response) => response.status).sort(), [201, 409]);
      await Promise.all(simultaneous.map((response) => response.json()));
    } finally {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
