const crypto = require('crypto');
const MaintenanceIssue = require('../models/MaintenanceIssue');
const Classroom = require('../models/Classroom');
const WorkOrder = require('../models/WorkOrder');
const MaintenanceHistory = require('../models/MaintenanceHistory');
const Notification = require('../models/Notification');
const User = require('../models/User');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const { uploadBufferToCloudinary } = require('../services/uploadService');
const AuditLog = require('../models/AuditLog');
const Staff = require('../models/Staff');
const FacilityAsset = require('../models/FacilityAsset');

const listIssues = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.user.role === 'student' || req.user.role === 'faculty') {
    filter.reporter = req.user._id;
  } else if (req.user.role === 'maintenance') {
    filter.assignedStaff = req.user._id;
  }

  if (req.query.status) filter.status = req.query.status;
  if (req.query.priority) filter.priority = req.query.priority;
  if (req.query.category) filter.category = req.query.category;

  const issues = await MaintenanceIssue.find(filter)
    .populate('reporter', 'name email role')
    .populate('building', 'name buildingCode')
    .populate('floor', 'floorNumber floorName')
    .populate('classroom', 'roomNumber status')
    .populate('facility', 'facilityName category status')
    .populate('assignedStaff', 'name email')
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();

  res.json({ success: true, data: issues });
});

const getIssue = asyncHandler(async (req, res) => {
  const issue = await MaintenanceIssue.findById(req.params.id)
    .populate('reporter', 'name email role')
    .populate('building', 'name buildingCode')
    .populate('floor', 'floorNumber floorName')
    .populate('classroom', 'roomNumber status')
    .populate('facility', 'facilityName category status')
    .populate('assignedStaff', 'name email')
    .populate('statusHistory.changedBy', 'name role');

  if (!issue) throw new AppError('Maintenance issue not found', 404);
  res.json({ success: true, data: issue });
});

const createIssue = asyncHandler(async (req, res) => {
  const { classroom: classroomId, facility: facilityId, description, category, priority = 'Medium' } = req.body;
  const classroom = await Classroom.findById(classroomId);
  if (!classroom) throw new AppError('Classroom not found', 404);
  let facility = null;
  if (facilityId) {
    facility = await FacilityAsset.findOne({ _id: facilityId, classroom: classroom._id, isActive: true });
    if (!facility) throw new AppError('Selected facility is not active in this classroom', 400);
  }

  const photos = [];
  if (req.files && req.files.length > 0) {
    for (const file of req.files) {
      const uploaded = await uploadBufferToCloudinary(file.buffer, 'campusiq/complaints');
      photos.push(uploaded);
    }
  }

  const issueId = `ISS-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto
    .randomBytes(3)
    .toString('hex')
    .toUpperCase()}`;

  const issue = await MaintenanceIssue.create({
    issueId,
    reporter: req.user._id,
    building: classroom.building,
    floor: classroom.floor,
    classroom: classroom._id,
    facility: facility?._id || null,
    description,
    category,
    priority,
    photos,
    status: 'REPORTED',
    statusHistory: [
      {
        status: 'REPORTED',
        changedBy: req.user._id,
        note: 'Complaint submitted',
      },
    ],
  });
  if (facility) {
    facility.failureCount += 1;
    facility.faultyQuantity = Math.min(facility.totalQuantity, facility.faultyQuantity + 1);
    facility.operationalQuantity = Math.max(0, facility.totalQuantity - facility.faultyQuantity);
    facility.status = facility.operationalQuantity === 0 ? 'FAULTY' : 'PARTIALLY_WORKING';
    await facility.save();
  }

  await MaintenanceHistory.create({
    issue: issue._id,
    classroom: classroom._id,
    performedBy: req.user._id,
    action: 'REPORTED',
    notes: description,
  });

  const populated = await MaintenanceIssue.findById(issue._id)
    .populate('reporter', 'name email')
    .populate('building', 'name buildingCode')
    .populate('floor', 'floorNumber floorName')
    .populate('classroom', 'roomNumber')
    .populate('facility', 'facilityName category status');

  const io = req.app.get('io');
  let adminNotifications = [];
  if (req.user.role === 'student') {
    const admins = await User.find({ role: 'admin', isActive: true }).select('_id').lean();
    if (admins.length) {
      adminNotifications = await Notification.insertMany(
        admins.map((admin) => ({
          recipient: admin._id,
          title: 'New Student Maintenance Issue',
          message: `${req.user.name} reported issue ${issue.issueId}.`,
          type: 'maintenance',
          link: '/admin/maintenance',
        }))
      );
    }
  }

  if (io) {
    for (const notification of adminNotifications) {
      io.to(`user:${notification.recipient}`).emit('notification:new', notification);
    }
    if (facility) io.emit('facility:updated', { classroomId: facility.classroom, facilityId: facility._id });
  }

  res.status(201).json({ success: true, data: populated });
});

const assignStaff = asyncHandler(async (req, res) => {
  const { staffId, notes = '' } = req.body;
  const issue = await MaintenanceIssue.findById(req.params.id);
  if (!issue) throw new AppError('Maintenance issue not found', 404);

  issue.assignedStaff = staffId;
  issue.status = 'ASSIGNED';
  issue.statusHistory.push({
    status: 'ASSIGNED',
    changedBy: req.user._id,
    note: notes || 'Assigned to maintenance staff',
  });
  await issue.save();

  const workOrderNumber = `WO-${Date.now().toString().slice(-6)}-${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;

  await WorkOrder.create({
    workOrderNumber,
    issue: issue._id,
    assignedTo: staffId,
    assignedBy: req.user._id,
    notes,
  });
  await Staff.updateOne({ user: staffId }, { $inc: { activeTasksCount: 1 } });
  await AuditLog.create({
    actor: req.user._id,
    action: 'STAFF_ASSIGNMENT_APPROVED',
    entityType: 'MaintenanceIssue',
    entityId: String(issue._id),
    details: { staffId: String(staffId), method: 'direct-administrator-approval' },
  });

  const notification = await Notification.create({
    recipient: staffId,
    title: 'New Maintenance Assignment',
    message: `You have been assigned issue ${issue.issueId} (${issue.priority} priority).`,
    type: 'assignment',
    link: '/maintenance/tasks',
  });

  const io = req.app.get('io');
  if (io) {
    io.to(`user:${staffId}`).emit('notification:new', notification);
    io.to(`user:${staffId}`).emit('maintenance:assigned', { issueId: issue._id, staffId });
    io.emit('maintenance:statusChanged', { issueId: issue._id, status: issue.status });
  }

  res.json({ success: true, data: issue });
});

const updateStatus = asyncHandler(async (req, res) => {
  const { status, note = '' } = req.body;
  const issue = await MaintenanceIssue.findById(req.params.id);
  if (!issue) throw new AppError('Maintenance issue not found', 404);

  // Sensitive actions require admin approval
  if (['CLOSED', 'REJECTED'].includes(status) && req.user.role !== 'admin') {
    throw new AppError('Only administrators can close or reject maintenance issues', 403);
  }

  issue.status = status;
  issue.statusHistory.push({
    status,
    changedBy: req.user._id,
    note,
  });

  if (req.files && req.files.length > 0) {
    for (const file of req.files) {
      const uploaded = await uploadBufferToCloudinary(file.buffer, 'campusiq/evidence');
      issue.repairEvidence.push(uploaded);
    }
  }

  if (issue.facility && status === 'IN_PROGRESS') {
    await FacilityAsset.findByIdAndUpdate(issue.facility, { status: 'UNDER_MAINTENANCE' });
  }
  if (issue.facility && status === 'RESOLVED') {
    await FacilityAsset.findByIdAndUpdate(issue.facility, {
      $push: { maintenanceRecords: { date: new Date(), issue: issue._id, note: note || 'Repair marked complete; awaiting authorized verification.' } },
      lastMaintenanceDate: new Date(),
      status: 'UNDER_MAINTENANCE',
    });
  }

  await issue.save();

  const workOrder = await WorkOrder.findOne({ issue: issue._id });
  if (workOrder) {
    if (status === 'IN_PROGRESS') workOrder.status = 'IN_PROGRESS';
    if (status === 'RESOLVED') {
      workOrder.status = 'COMPLETED';
      workOrder.completedAt = new Date();
    }
    if (['CLOSED', 'REJECTED'].includes(status)) {
      workOrder.status = status === 'REJECTED' ? 'CANCELLED' : 'COMPLETED';
      workOrder.completedAt = new Date();
    }
    await workOrder.save();
  }

  if (['RESOLVED', 'CLOSED', 'REJECTED'].includes(status) && issue.assignedStaff) {
    await Staff.updateOne(
      { user: issue.assignedStaff, activeTasksCount: { $gt: 0 } },
      { $inc: { activeTasksCount: -1 } }
    );
  }
  if (['RESOLVED', 'CLOSED'].includes(status)) {
    await Classroom.findByIdAndUpdate(issue.classroom, { status: 'available' });
  }

  await MaintenanceHistory.create({
    issue: issue._id,
    classroom: issue.classroom,
    performedBy: req.user._id,
    action: status,
    notes: note,
  });

  await Notification.create({
    recipient: issue.reporter,
    title: 'Complaint Status Updated',
    message: `Issue ${issue.issueId} status changed to ${status}.`,
    type: 'maintenance',
    link: `/complaints/${issue._id}`,
  });

  const io = req.app.get('io');
  if (io) {
    io.emit('maintenance:statusChanged', { issueId: issue._id, status });
    if (issue.facility) io.emit('facility:updated', { classroomId: issue.classroom, facilityId: issue.facility });
  }

  res.json({ success: true, data: issue });
});

const restrictRoom = asyncHandler(async (req, res) => {
  const issue = await MaintenanceIssue.findById(req.params.id);
  if (!issue) throw new AppError('Maintenance issue not found', 404);
  await Classroom.findByIdAndUpdate(issue.classroom, { status: 'restricted' });
  issue.status = 'AWAITING_INSPECTION';
  issue.statusHistory.push({
    status: 'AWAITING_INSPECTION',
    changedBy: req.user._id,
    note: req.body.note || 'Room restricted pending authorized safety inspection',
  });
  await issue.save();
  await AuditLog.create({
    actor: req.user._id,
    action: 'ROOM_RESTRICTED',
    entityType: 'MaintenanceIssue',
    entityId: String(issue._id),
    details: { classroom: String(issue.classroom), reason: req.body.note || '' },
  });
  const io = req.app.get('io');
  if (io) {
    io.to('role:admin').emit('maintenance:safetyRestriction', { issueId: issue._id, classroomId: issue.classroom });
    io.emit('classroom:updated', { classroomId: issue.classroom, status: 'restricted' });
  }
  res.json({ success: true, data: issue });
});

const clearSafetyRestriction = asyncHandler(async (req, res) => {
  const issue = await MaintenanceIssue.findById(req.params.id);
  if (!issue) throw new AppError('Maintenance issue not found', 404);
  if (!req.body.inspectionNote) throw new AppError('A human inspection note is required', 400);
  await Classroom.findByIdAndUpdate(issue.classroom, { status: 'available' });
  issue.status = 'CLOSED';
  issue.statusHistory.push({
    status: 'CLOSED',
    changedBy: req.user._id,
    note: `Authorized safety clearance: ${req.body.inspectionNote}`,
  });
  await issue.save();
  if (issue.assignedStaff) {
    await Staff.updateOne(
      { user: issue.assignedStaff, activeTasksCount: { $gt: 0 } },
      { $inc: { activeTasksCount: -1 } }
    );
  }
  await WorkOrder.updateOne(
    { issue: issue._id },
    { $set: { status: 'COMPLETED', completedAt: new Date() } }
  );
  await AuditLog.create({
    actor: req.user._id,
    action: 'SAFETY_CLEARANCE_APPROVED',
    entityType: 'MaintenanceIssue',
    entityId: String(issue._id),
    details: { classroom: String(issue.classroom), inspectionNote: req.body.inspectionNote },
  });
  const io = req.app.get('io');
  if (io) {
    io.to('role:admin').emit('maintenance:safetyCleared', { issueId: issue._id, classroomId: issue.classroom });
    io.emit('classroom:updated', { classroomId: issue.classroom, status: 'available' });
  }
  res.json({ success: true, data: issue });
});

module.exports = {
  listIssues,
  getIssue,
  createIssue,
  assignStaff,
  updateStatus,
  restrictRoom,
  clearSafetyRestriction,
};
