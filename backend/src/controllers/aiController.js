const MaintenanceIssue = require('../models/MaintenanceIssue');
const crypto = require('crypto');
const Classroom = require('../models/Classroom');
const Booking = require('../models/Booking');
const Staff = require('../models/Staff');
const MaintenanceHistory = require('../models/MaintenanceHistory');
const WorkOrder = require('../models/WorkOrder');
const bookingService = require('../services/bookingService');
const AuditLog = require('../models/AuditLog');
const Notification = require('../models/Notification');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { uploadBufferToCloudinary } = require('../services/uploadService');

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000';
const AI_INTERNAL_SECRET = process.env.AI_INTERNAL_SECRET;

const callAIService = async (path, body, timeoutMs = 20000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${AI_SERVICE_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(AI_INTERNAL_SECRET ? { 'x-internal-secret': AI_INTERNAL_SECRET } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new AppError(payload.detail || payload.message || 'AI service request failed', response.status);
    }
    return payload;
  } catch (error) {
    if (error.name === 'AbortError') throw new AppError('AI service request timed out', 504);
    if (error instanceof AppError) throw error;
    throw new AppError('AI service is unavailable', 503);
  } finally {
    clearTimeout(timer);
  }
};

const command = asyncHandler(async (req, res) => {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const [issues, classrooms, bookings, staff] = await Promise.all([
    MaintenanceIssue.find().populate('building', 'name').populate('classroom', 'roomNumber').populate('assignedStaff', 'name').sort({ createdAt: -1 }).limit(200).lean(),
    Classroom.find({ isActive: true }).populate('building', 'name').populate('floor', 'floorName').populate('department', 'name').lean(),
    Booking.find({ date: today, status: 'CONFIRMED' }).populate('classroom', 'roomNumber').lean(),
    Staff.find().populate('user', 'name email').lean(),
  ]);

  const context = {
    today,
    issues,
    classrooms,
    bookings,
    staff,
  };
  const payload = await callAIService('/command', { message: req.body.message, role: req.user.role, context });
  res.json({ success: true, data: payload });
});

const vision = asyncHandler(async (req, res) => {
  const photos = [];
  for (const file of req.files || []) {
    photos.push(await uploadBufferToCloudinary(file.buffer, 'campusiq/complaints'));
  }
  if (photos.length === 0) throw new AppError('At least one photograph is required', 400);
  const payload = await callAIService('/vision', {
    classroomId: req.body.classroom,
    imageUrls: photos.map((photo) => photo.url),
  });
  res.json({ success: true, data: { ...payload, photos } });
});

const predictiveMaintenance = asyncHandler(async (req, res) => {
  const filter = req.body.classroomId ? { classroom: req.body.classroomId } : {};
  const history = await MaintenanceHistory.find(filter)
    .populate('classroom', 'roomNumber')
    .sort({ createdAt: -1 })
    .limit(500)
    .lean();
  const payload = await callAIService('/predictive-maintenance', {
    classroomId: req.body.classroomId,
    history,
  });
  res.json({ success: true, data: payload });
});

const monitor = asyncHandler(async (_req, res) => {
  const now = new Date();
  const overdueDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const [issues, workOrders, classrooms] = await Promise.all([
    MaintenanceIssue.find({ createdAt: { $lte: overdueDate } }).populate('classroom', 'roomNumber').lean(),
    WorkOrder.find({ status: { $in: ['OPEN', 'IN_PROGRESS'] } }).populate('assignedTo', 'name').lean(),
    Classroom.find({ isActive: true }).populate('building', 'name').lean(),
  ]);
  const payload = await callAIService('/monitor', {
    today: now.toISOString().slice(0, 10),
    overdueIssues: issues,
    openWorkOrders: workOrders,
    classrooms,
  });
  res.json({ success: true, data: payload });
});

const bookingIntent = asyncHandler(async (req, res) => {
  const payload = await callAIService('/booking-intent', {
    message: req.body.message,
  });
  const query = {
    capacity: payload.capacity,
    facilities: payload.facilities,
    department: payload.departmentId,
    building: payload.buildingId,
    floor: payload.floorId,
    date: payload.date,
    startTime: payload.startTime,
    endTime: payload.endTime,
  };
  const ranked = await bookingService.searchAvailableClassrooms(query);
  const suitable = ranked
    .filter((room) => room.isAvailableForSlot)
    .sort((a, b) => (b.capacity || 0) - (a.capacity || 0))
    .slice(0, 10);
  res.json({
    success: true,
    data: {
      intent: payload,
      options: suitable,
      requiresConfirmation: true,
      message: suitable.length
        ? 'Suitable classrooms found. Confirm one before a booking is submitted.'
        : 'No suitable classrooms match the requested date and time.',
    },
  });
});

const maintenanceSummary = asyncHandler(async (req, res) => {
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const filter = { status: { $nin: ['RESOLVED', 'CLOSED', 'REJECTED'] } };
  if (req.query.category) filter.category = req.query.category;
  const [openIssues, overdueIssues, workOrders] = await Promise.all([
    MaintenanceIssue.find(filter)
      .populate('building', 'name')
      .populate('floor', 'floorName')
      .populate('classroom', 'roomNumber')
      .populate('assignedStaff', 'name')
      .sort({ priority: -1, createdAt: -1 })
      .limit(200)
      .lean(),
    MaintenanceIssue.countDocuments({ ...filter, createdAt: { $lte: cutoff } }),
    WorkOrder.find({ status: { $in: ['OPEN', 'ACCEPTED', 'IN_PROGRESS'] } })
      .populate('assignedTo', 'name')
      .lean(),
  ]);
  const categoryCounts = openIssues.reduce((totals, issue) => {
    totals[issue.category] = (totals[issue.category] || 0) + 1;
    return totals;
  }, {});
  const payload = await callAIService('/maintenance-summary', {
    openIssues,
    overdueCount: overdueIssues,
    workOrders,
    categoryCounts,
  }).catch(() => ({
    success: true,
    summary: 'Maintenance data retrieved successfully.',
  }));
  res.json({
    success: true,
    data: {
      ...payload,
      openIssues,
      overdueCount: overdueIssues,
      categoryCounts,
      workOrders,
    },
  });
});

const safetyEvaluate = asyncHandler(async (req, res) => {
  const issue = await MaintenanceIssue.findById(req.body.issueId)
    .populate('classroom', 'roomNumber status')
    .populate('building', 'name');
  if (!issue) throw new AppError('Maintenance issue not found', 404);
  const hazardousCategories = ['Electrical', 'Structural damage'];
  const dangerous = hazardousCategories.includes(issue.category) || issue.priority === 'Critical';
  const result = await callAIService('/safety-review', {
    issue: {
      issueId: issue.issueId,
      category: issue.category,
      priority: issue.priority,
      description: issue.description,
      classroom: issue.classroom?.roomNumber,
      building: issue.building?.name,
    },
  }).catch(() => ({ success: true }));
  const evaluation = {
    ...result,
    hazardFlagged: dangerous || Boolean(result.hazardFlagged),
    restrictRecommended: dangerous,
    requiresHumanInspection: dangerous,
    roomClearedByAgent: false,
  };
  if (evaluation.hazardFlagged) {
    const io = req.app.get('io');
    if (io) {
      io.to('role:admin').emit('maintenance:safetyAlert', {
        issueId: issue._id,
        classroomId: issue.classroom?._id,
        priority: issue.priority,
        category: issue.category,
      });
    }
  }
  res.json({ success: true, data: evaluation });
});

const staffRecommendations = asyncHandler(async (req, res) => {
  const issue = await MaintenanceIssue.findById(req.body.issueId)
    .populate('classroom', 'roomNumber building floor')
    .populate('building', 'name')
    .populate('floor', 'floorName');
  if (!issue) throw new AppError('Maintenance issue not found', 404);

  const [staffProfiles, openWorkOrders] = await Promise.all([
    Staff.find({ availabilityStatus: 'available' })
      .populate('user', 'name email role isActive')
      .populate('department', 'name shortName')
      .lean(),
    WorkOrder.find({ status: { $in: ['OPEN', 'ACCEPTED', 'IN_PROGRESS'] } })
      .select('assignedTo')
      .lean(),
  ]);
  const workload = openWorkOrders.reduce((counts, order) => {
    const id = String(order.assignedTo);
    counts[id] = (counts[id] || 0) + 1;
    return counts;
  }, {});
  const recommendations = staffProfiles
    .filter((profile) => profile.user?.isActive)
    .map((profile) => {
      const specialization = (profile.specialization || '').toLowerCase();
      const category = issue.category.toLowerCase();
      const specializationMatch =
        specialization.includes(category.split(' ')[0]) ||
        specialization.includes(issue.category.toLowerCase().split(' ')[0]);
      const locationMatch = String(profile.department?._id) === String(issue.building);
      const activeTasks = workload[String(profile.user._id)] || profile.activeTasksCount || 0;
      const score = (specializationMatch ? 50 : 0) + (locationMatch ? 25 : 0) + Math.max(0, 25 - activeTasks * 5);
      return {
        staffId: profile.user._id,
        name: profile.user.name,
        specialization: profile.specialization,
        activeTasks,
        availabilityStatus: profile.availabilityStatus,
        score,
      };
    })
    .sort((a, b) => b.score - a.score);
  res.json({
    success: true,
    data: {
      issueId: issue._id,
      recommendations,
      requiresAdministratorApproval: true,
    },
  });
});

const approveStaffAssignment = asyncHandler(async (req, res) => {
  const issue = await MaintenanceIssue.findById(req.body.issueId);
  if (!issue) throw new AppError('Maintenance issue not found', 404);
  if (!req.body.staffId) throw new AppError('Staff selection is required', 400);
  const staff = await Staff.findOne({ user: req.body.staffId }).populate('user', 'name role');
  if (!staff || staff.user?.role !== 'maintenance') throw new AppError('Valid maintenance staff is required', 400);

  issue.assignedStaff = req.body.staffId;
  issue.status = 'ASSIGNED';
  issue.statusHistory.push({
    status: 'ASSIGNED',
    changedBy: req.user._id,
    note: req.body.note || 'Staff assignment approved by administrator',
  });
  await issue.save();
  await Staff.updateOne({ user: req.body.staffId }, { $inc: { activeTasksCount: 1 } });
  await WorkOrder.create({
    workOrderNumber: `WO-${Date.now().toString().slice(-8)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    issue: issue._id,
    assignedTo: req.body.staffId,
    assignedBy: req.user._id,
    status: 'OPEN',
    notes: req.body.note || 'Created from an approved staff allocation recommendation',
  });
  await AuditLog.create({
    actor: req.user._id,
    action: 'STAFF_ASSIGNMENT_APPROVED',
    entityType: 'MaintenanceIssue',
    entityId: String(issue._id),
    details: { staffId: String(req.body.staffId), recommendationApproved: true },
  });
  const notification = await Notification.create({
    recipient: req.body.staffId,
    title: 'Maintenance Assignment Approved',
    message: `You have been assigned issue ${issue.issueId}.`,
    type: 'assignment',
    link: '/maintenance/tasks',
  });
  const io = req.app.get('io');
  if (io) {
    io.to(`user:${req.body.staffId}`).emit('notification:new', notification);
    io.to(`user:${req.body.staffId}`).emit('maintenance:assigned', { issueId: issue._id, staffId: req.body.staffId });
    io.to('role:admin').emit('maintenance:assignmentApproved', { issueId: issue._id, staffId: req.body.staffId });
  }
  res.json({ success: true, data: issue });
});

module.exports = {
  command,
  vision,
  predictiveMaintenance,
  monitor,
  bookingIntent,
  maintenanceSummary,
  safetyEvaluate,
  staffRecommendations,
  approveStaffAssignment,
};
