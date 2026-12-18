const FacilityAsset = require('../models/FacilityAsset');
const Building = require('../models/Building');
const Floor = require('../models/Floor');
const Classroom = require('../models/Classroom');
const MaintenanceIssue = require('../models/MaintenanceIssue');
const AuditLog = require('../models/AuditLog');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const { uploadBufferToCloudinary } = require('../services/uploadService');

const populateFacility = (query) => query
  .populate('department', 'name shortName departmentCode')
  .populate('building', 'name buildingCode')
  .populate('floor', 'floorNumber floorName')
  .populate('classroom', 'roomNumber capacity');

const validateLocation = async ({ building, floor, classroom }) => {
  const [buildingDoc, floorDoc, classroomDoc] = await Promise.all([
    Building.findById(building).select('_id'),
    Floor.findById(floor).select('building'),
    Classroom.findById(classroom).select('building floor'),
  ]);
  if (!buildingDoc || !floorDoc || !classroomDoc) throw new AppError('Building, floor, or classroom not found', 404);
  if (String(floorDoc.building) !== String(building) ||
      String(classroomDoc.building) !== String(building) ||
      String(classroomDoc.floor) !== String(floor)) {
    throw new AppError('Facility location must match its classroom building and floor', 400);
  }
};

const list = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.user.role !== 'admin' || req.query.includeRemoved !== 'true') filter.isActive = true;
  for (const key of ['building', 'floor', 'classroom', 'department', 'category', 'status']) {
    if (req.query[key]) filter[key] = req.query[key];
  }
  if (req.query.search) filter.facilityName = { $regex: String(req.query.search).trim(), $options: 'i' };
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const [items, total] = await Promise.all([
    populateFacility(FacilityAsset.find(filter).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit)).lean(),
    FacilityAsset.countDocuments(filter),
  ]);
  res.json({ success: true, data: items, pagination: { total, page, limit } });
});

const create = asyncHandler(async (req, res) => {
  await validateLocation(req.body);
  const images = [];
  for (const file of req.files || []) {
    images.push(await uploadBufferToCloudinary(file.buffer, 'campusiq/facilities'));
  }
  const totalQuantity = Number(req.body.totalQuantity);
  const facility = await FacilityAsset.create({
    ...req.body,
    department: req.body.department || null,
    installationDate: req.body.installationDate || null,
    warrantyExpiry: req.body.warrantyExpiry || null,
    lastMaintenanceDate: req.body.lastMaintenanceDate || null,
    nextMaintenanceDate: req.body.nextMaintenanceDate || null,
    totalQuantity,
    operationalQuantity: req.body.operationalQuantity === undefined ? totalQuantity : Number(req.body.operationalQuantity),
    faultyQuantity: Number(req.body.faultyQuantity || 0),
    images,
  });
  const io = req.app.get('io');
  if (io) io.emit('facility:updated', { classroomId: facility.classroom, facilityId: facility._id });
  res.status(201).json({ success: true, data: facility });
});

const getById = asyncHandler(async (req, res) => {
  const filter = { _id: req.params.id };
  if (req.user.role !== 'admin') filter.isActive = true;
  const facility = await populateFacility(FacilityAsset.findOne(filter));
  if (!facility) throw new AppError('Facility not found', 404);
  res.json({ success: true, data: facility });
});

const update = asyncHandler(async (req, res) => {
  const current = await FacilityAsset.findById(req.params.id);
  if (!current) throw new AppError('Facility not found', 404);
  if (req.body.status === 'OPERATIONAL' && current.status !== 'OPERATIONAL') {
    throw new AppError('Operational status requires authorized repair verification', 403);
  }
  const location = {
    building: req.body.building || current.building,
    floor: req.body.floor || current.floor,
    classroom: req.body.classroom || current.classroom,
  };
  await validateLocation(location);
  const allowed = [
    'facilityName', 'category', 'description', 'department', 'building', 'floor', 'classroom',
    'totalQuantity', 'operationalQuantity', 'faultyQuantity', 'status', 'condition',
    'installationDate', 'warrantyExpiry', 'lastMaintenanceDate', 'nextMaintenanceDate',
  ];
  for (const field of allowed) {
    if (req.body[field] !== undefined) {
      current[field] = req.body[field] === '' && ['department', 'installationDate', 'warrantyExpiry', 'lastMaintenanceDate', 'nextMaintenanceDate'].includes(field)
        ? null
        : req.body[field];
    }
  }
  for (const file of req.files || []) {
    current.images.push(await uploadBufferToCloudinary(file.buffer, 'campusiq/facilities'));
  }
  if (current.operationalQuantity + current.faultyQuantity > current.totalQuantity) {
    throw new AppError('Operational plus faulty quantities cannot exceed total quantity', 400);
  }
  await current.save();
  await AuditLog.create({ actor: req.user._id, action: 'FACILITY_UPDATED', entityType: 'FacilityAsset', entityId: String(current._id) });
  const io = req.app.get('io');
  if (io) io.emit('facility:updated', { classroomId: current.classroom, facilityId: current._id });
  res.json({ success: true, data: current });
});

const remove = asyncHandler(async (req, res) => {
  const facility = await FacilityAsset.findById(req.params.id);
  if (!facility) throw new AppError('Facility not found', 404);
  facility.isActive = false;
  facility.status = 'REMOVED';
  facility.removedAt = new Date();
  await facility.save();
  await AuditLog.create({ actor: req.user._id, action: 'FACILITY_REMOVED', entityType: 'FacilityAsset', entityId: String(facility._id) });
  res.json({ success: true, data: facility });
});

const status = asyncHandler(async (req, res) => {
  const facility = await FacilityAsset.findById(req.params.id);
  if (!facility) throw new AppError('Facility not found', 404);
  if (req.user.role === 'maintenance') {
    const assignedIssue = await MaintenanceIssue.exists({
      facility: facility._id,
      assignedStaff: req.user._id,
      status: { $in: ['ASSIGNED', 'IN_PROGRESS', 'REOPENED'] },
    });
    if (!assignedIssue) throw new AppError('Facility status updates require an assigned maintenance issue', 403);
  }
  const allowed = req.user.role === 'admin'
    ? FacilityAsset.FACILITY_STATUSES.filter((value) => !['REMOVED', 'OPERATIONAL'].includes(value))
    : ['UNDER_MAINTENANCE', 'FAULTY', 'PARTIALLY_WORKING'];
  if (!allowed.includes(req.body.status)) throw new AppError('Status transition is not permitted', 403);
  facility.status = req.body.status;
  if (req.body.status === 'FAULTY') {
    facility.operationalQuantity = 0;
    facility.faultyQuantity = facility.totalQuantity;
  } else if (req.body.status === 'PARTIALLY_WORKING') {
    facility.operationalQuantity = Math.min(facility.operationalQuantity, Math.max(0, facility.totalQuantity - 1));
    facility.faultyQuantity = facility.totalQuantity - facility.operationalQuantity;
  }
  if (req.body.condition) facility.condition = String(req.body.condition).slice(0, 100);
  await facility.save();
  await AuditLog.create({ actor: req.user._id, action: 'FACILITY_STATUS_UPDATED', entityType: 'FacilityAsset', entityId: String(facility._id), details: { status: facility.status } });
  const io = req.app.get('io');
  if (io) io.emit('facility:updated', { classroomId: facility.classroom, facilityId: facility._id });
  res.json({ success: true, data: facility });
});

const addMaintenance = asyncHandler(async (req, res) => {
  const facility = await FacilityAsset.findById(req.params.id);
  if (!facility || !facility.isActive) throw new AppError('Facility not found', 404);
  let issueId = req.body.issue || null;
  if (req.user.role === 'maintenance') {
    const issue = await MaintenanceIssue.findOne({
      _id: issueId,
      facility: facility._id,
      assignedStaff: req.user._id,
      status: { $in: ['ASSIGNED', 'IN_PROGRESS', 'REOPENED'] },
    }).select('_id');
    if (!issue) throw new AppError('Maintenance notes require your assigned facility issue', 403);
    issueId = issue._id;
  }
  const nextDate = req.body.nextMaintenanceDate ? new Date(req.body.nextMaintenanceDate) : null;
  facility.maintenanceRecords.push({
    note: String(req.body.note || '').slice(0, 1000),
    issue: issueId,
    nextMaintenanceDate: nextDate,
    date: req.body.date ? new Date(req.body.date) : new Date(),
  });
  facility.lastMaintenanceDate = req.body.date ? new Date(req.body.date) : new Date();
  if (nextDate) facility.nextMaintenanceDate = nextDate;
  facility.status = 'UNDER_MAINTENANCE';
  await facility.save();
  await AuditLog.create({ actor: req.user._id, action: 'FACILITY_MAINTENANCE_RECORDED', entityType: 'FacilityAsset', entityId: String(facility._id) });
  const io = req.app.get('io');
  if (io) io.emit('facility:updated', { classroomId: facility.classroom, facilityId: facility._id });
  res.status(201).json({ success: true, data: facility });
});

const verifyRepair = asyncHandler(async (req, res) => {
  const facility = await FacilityAsset.findById(req.params.id);
  if (!facility || !facility.isActive) throw new AppError('Facility not found', 404);
  if (!req.body.inspectionNote || String(req.body.inspectionNote).trim().length < 5) {
    throw new AppError('Authorized inspection note is required before clearance', 400);
  }
  facility.status = 'OPERATIONAL';
  const operationalQuantity = req.body.operationalQuantity === undefined ? facility.totalQuantity : Number(req.body.operationalQuantity);
  if (!Number.isInteger(operationalQuantity) || operationalQuantity < 0 || operationalQuantity > facility.totalQuantity) {
    throw new AppError('Operational quantity must be between zero and total quantity', 400);
  }
  facility.operationalQuantity = operationalQuantity;
  facility.faultyQuantity = Math.max(0, facility.totalQuantity - facility.operationalQuantity);
  facility.lastMaintenanceDate = new Date();
  const latest = facility.maintenanceRecords[facility.maintenanceRecords.length - 1];
  if (latest) {
    latest.verifiedBy = req.user._id;
    latest.verifiedAt = new Date();
    latest.note = `${latest.note || ''} | Clearance: ${String(req.body.inspectionNote).slice(0, 500)}`;
  } else {
    facility.maintenanceRecords.push({ note: `Authorized clearance: ${req.body.inspectionNote}`, verifiedBy: req.user._id, verifiedAt: new Date() });
  }
  await facility.save();
  await AuditLog.create({ actor: req.user._id, action: 'FACILITY_REPAIR_VERIFIED', entityType: 'FacilityAsset', entityId: String(facility._id) });
  const io = req.app.get('io');
  if (io) io.emit('facility:updated', { classroomId: facility.classroom, facilityId: facility._id });
  res.json({ success: true, data: facility });
});

const classroomFacilities = asyncHandler(async (req, res) => {
  const rooms = await Classroom.findById(req.params.id).select('_id');
  if (!rooms) throw new AppError('Classroom not found', 404);
  const items = await populateFacility(FacilityAsset.find({ classroom: rooms._id, isActive: true }).sort({ category: 1, facilityName: 1 })).lean();
  res.json({ success: true, data: items });
});

const analytics = asyncHandler(async (_req, res) => {
  const today = new Date();
  const upcoming = new Date(today.getTime() + 30 * 24 * 60 * 60 * 1000);
  const active = { isActive: true };
  const [total, operational, faulty, underMaintenance, unavailable, upcomingMaintenance, overdueMaintenance, category, department, failures] = await Promise.all([
    FacilityAsset.countDocuments(active),
    FacilityAsset.countDocuments({ ...active, status: 'OPERATIONAL' }),
    FacilityAsset.countDocuments({ ...active, status: { $in: ['FAULTY', 'PARTIALLY_WORKING'] } }),
    FacilityAsset.countDocuments({ ...active, status: 'UNDER_MAINTENANCE' }),
    FacilityAsset.countDocuments({ ...active, status: 'UNAVAILABLE' }),
    FacilityAsset.countDocuments({ ...active, nextMaintenanceDate: { $gte: today, $lte: upcoming } }),
    FacilityAsset.countDocuments({ ...active, nextMaintenanceDate: { $lt: today } }),
    FacilityAsset.aggregate([{ $match: active }, { $group: { _id: '$category', count: { $sum: 1 } } }, { $project: { name: '$_id', count: 1, _id: 0 } }]),
    FacilityAsset.aggregate([
      { $match: active },
      { $group: { _id: '$department', count: { $sum: 1 } } },
      { $lookup: { from: 'departments', localField: '_id', foreignField: '_id', as: 'dept' } },
      { $unwind: { path: '$dept', preserveNullAndEmptyArrays: true } },
      { $project: { name: { $ifNull: ['$dept.shortName', 'Shared'] }, count: 1, _id: 0 } },
    ]),
    FacilityAsset.find(active).sort({ failureCount: -1 }).limit(10).select('facilityName category failureCount classroom').populate('classroom', 'roomNumber').lean(),
  ]);
  res.json({ success: true, data: {
    summary: { total, operational, faulty, underMaintenance, unavailable, upcomingMaintenance, overdueMaintenance },
    category, department, failures,
  } });
});

module.exports = { list, create, getById, update, remove, status, addMaintenance, verifyRepair, classroomFacilities, analytics };
