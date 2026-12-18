const crypto = require('crypto');
const QRCodeLib = require('qrcode');
const Classroom = require('../models/Classroom');
const Building = require('../models/Building');
const Floor = require('../models/Floor');
const Booking = require('../models/Booking');
const MaintenanceIssue = require('../models/MaintenanceIssue');
const FacilityAsset = require('../models/FacilityAsset');
const QRCodeModel = require('../models/QRCode');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const { parseTimeToMinutes } = require('../utils/timeUtils');

const generateQRForClassroom = async (classroomId) => {
  const identifier = `CIQ-RM-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  const payload = JSON.stringify({ type: 'campusiq_room', id: identifier });
  const dataUrl = await QRCodeLib.toDataURL(payload, { width: 300, margin: 2 });

  const qrDoc = await QRCodeModel.create({
    identifier,
    classroom: classroomId,
    dataUrl,
  });

  await Classroom.findByIdAndUpdate(classroomId, { qrIdentifier: identifier });
  return qrDoc;
};

const listClassrooms = asyncHandler(async (req, res) => {
  const { building, floor, department, minCapacity, facility, status, search, page = 1, limit = 50 } = req.query;
  const filter = {};

  if (building) filter.building = building;
  if (floor) filter.floor = floor;
  if (department) filter.department = department;
  if (status) filter.status = status;
  if (minCapacity) filter.capacity = { $gte: Number(minCapacity) };
  if (facility) {
    const facilities = Array.isArray(facility) ? facility : String(facility).split(',');
    filter.facilities = { $all: facilities.map((f) => f.trim()).filter(Boolean) };
  }
  if (search) {
    filter.roomNumber = { $regex: search.trim(), $options: 'i' };
  }

  const skip = (Number(page) - 1) * Number(limit);
  const [items, total] = await Promise.all([
    Classroom.find(filter)
      .populate('building', 'name buildingCode')
      .populate('floor', 'floorNumber floorName')
      .populate('department', 'name shortName departmentCode')
      .sort({ roomNumber: 1 })
      .skip(skip)
      .limit(Number(limit))
      .lean(),
    Classroom.countDocuments(filter),
  ]);

  res.json({
    success: true,
    data: items,
    pagination: { total, page: Number(page), limit: Number(limit) },
  });
});

const getClassroom = asyncHandler(async (req, res) => {
  const classroom = await Classroom.findById(req.params.id)
    .populate('building', 'name buildingCode')
    .populate('floor', 'floorNumber floorName')
    .populate('department', 'name shortName departmentCode');

  if (!classroom) throw new AppError('Classroom not found', 404);
  const qr = await QRCodeModel.findOne({ classroom: classroom._id }).lean();
  res.json({ success: true, data: { ...classroom.toObject(), qr } });
});

const getClassroomAvailability = asyncHandler(async (req, res) => {
  const classroom = await Classroom.findById(req.params.id)
    .populate('building', 'name buildingCode')
    .populate('floor', 'floorNumber floorName')
    .populate('department', 'name shortName departmentCode')
    .lean();
  if (!classroom) throw new AppError('Classroom not found', 404);

  const date = String(req.query.date || '');
  const startTime = String(req.query.startTime || '');
  const endTime = String(req.query.endTime || '');
  const startMinutes = startTime ? parseTimeToMinutes(startTime) : null;
  const endMinutes = endTime ? parseTimeToMinutes(endTime) : null;
  if (!date || startMinutes === null || endMinutes === null || startMinutes >= endMinutes) {
    throw new AppError('A valid date, startTime, and endTime are required', 400);
  }

  const [bookings, issues, facilities] = await Promise.all([
    Booking.find({
      classroom: classroom._id,
      date,
      status: { $in: ['PENDING', 'CONFIRMED'] },
      endAt: { $gt: new Date() },
      startMinutes: { $lt: endMinutes },
      endMinutes: { $gt: startMinutes },
    })
      .select('user date startTime endTime purpose status startAt endAt')
      .populate('user', 'name role')
      .sort({ startMinutes: 1 })
      .lean(),
    ['admin', 'maintenance'].includes(req.user.role)
      ? MaintenanceIssue.find({
          classroom: classroom._id,
          ...(req.user.role === 'maintenance' ? { assignedStaff: req.user._id } : {}),
        })
          .select('issueId category priority description status createdAt updatedAt')
          .sort({ createdAt: -1 })
          .limit(5)
          .lean()
      : Promise.resolve([]),
    FacilityAsset.find({ classroom: classroom._id, isActive: true })
      .select('facilityName category totalQuantity operationalQuantity faultyQuantity status lastMaintenanceDate nextMaintenanceDate images')
      .lean(),
  ]);

  const visibleBookings = bookings.map((booking) => {
    const canSeeDetails =
      req.user.role === 'admin' || String(booking.user?._id) === String(req.user._id);
    return canSeeDetails
      ? booking
      : {
          date: booking.date,
          startTime: booking.startTime,
          endTime: booking.endTime,
          status: booking.status,
        };
  });
  const isRestricted = ['under_maintenance', 'restricted'].includes(classroom.status);
  const conflict = bookings.length > 0;
  const now = new Date();
  const occupiedNow = conflict && bookings.some(
    (booking) => new Date(booking.startAt) <= now && now < new Date(booking.endAt)
  );
  const status = isRestricted
    ? 'MAINTENANCE'
    : occupiedNow
    ? 'BUSY'
    : conflict
    ? 'RESERVED'
    : 'FREE';

  res.json({
    success: true,
    data: {
      classroom,
      status,
      selectedTime: { date, startTime, endTime },
      bookings: visibleBookings,
      maintenanceIssues: issues,
      facilities,
      maintenanceDetailsVisible: ['admin', 'maintenance'].includes(req.user.role),
    },
  });
});

const validateClassroomLocation = async (buildingId, floorId) => {
  const [building, floor] = await Promise.all([
    Building.findById(buildingId).select('_id'),
    Floor.findById(floorId).select('building'),
  ]);
  if (!building) throw new AppError('Building not found', 404);
  if (!floor) throw new AppError('Floor not found', 404);
  if (String(floor.building) !== String(building._id)) {
    throw new AppError('Selected floor does not belong to the selected building', 400);
  }
};

const createClassroom = asyncHandler(async (req, res) => {
  await validateClassroomLocation(req.body.building, req.body.floor);
  const classroom = await Classroom.create(req.body);
  await generateQRForClassroom(classroom._id);

  const populated = await Classroom.findById(classroom._id)
    .populate('building', 'name buildingCode')
    .populate('floor', 'floorNumber floorName')
    .populate('department', 'name shortName departmentCode');

  const io = req.app.get('io');
  if (io) {
    io.emit('classroom:created', { classroomId: classroom._id, buildingId: classroom.building, floorId: classroom.floor });
  }
  res.status(201).json({ success: true, data: populated });
});

const updateClassroom = asyncHandler(async (req, res) => {
  const existing = await Classroom.findById(req.params.id).select('building floor');
  if (!existing) throw new AppError('Classroom not found', 404);
  await validateClassroomLocation(
    req.body.building || existing.building,
    req.body.floor || existing.floor
  );
  const classroom = await Classroom.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true,
  })
    .populate('building', 'name buildingCode')
    .populate('floor', 'floorNumber floorName')
    .populate('department', 'name shortName departmentCode');

  const io = req.app.get('io');
  if (io) {
    io.emit('classroom:updated', { classroomId: classroom._id, status: classroom.status });
  }

  res.json({ success: true, data: classroom });
});

module.exports = {
  listClassrooms,
  getClassroom,
  getClassroomAvailability,
  createClassroom,
  updateClassroom,
  generateQRForClassroom,
};
