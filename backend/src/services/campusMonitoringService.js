const MaintenanceIssue = require('../models/MaintenanceIssue');
const WorkOrder = require('../models/WorkOrder');
const Classroom = require('../models/Classroom');
const Booking = require('../models/Booking');

const collectCampusMetrics = async () => {
  const now = new Date();
  const overdueCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const today = now.toISOString().slice(0, 10);

  const [
    overdueComplaints,
    criticalIssues,
    unassignedIssues,
    repeatedFailures,
    openWorkOrders,
    classrooms,
    todaysBookings,
  ] = await Promise.all([
    MaintenanceIssue.countDocuments({
      status: { $nin: ['RESOLVED', 'CLOSED', 'REJECTED'] },
      createdAt: { $lte: overdueCutoff },
    }),
    MaintenanceIssue.countDocuments({
      priority: 'Critical',
      status: { $nin: ['RESOLVED', 'CLOSED', 'REJECTED'] },
    }),
    MaintenanceIssue.countDocuments({
      status: { $nin: ['RESOLVED', 'CLOSED', 'REJECTED'] },
      assignedStaff: null,
    }),
    MaintenanceIssue.aggregate([
      { $match: { status: { $nin: ['RESOLVED', 'CLOSED', 'REJECTED'] } } },
      { $group: { _id: { classroom: '$classroom', category: '$category' }, count: { $sum: 1 } } },
      { $match: { count: { $gte: 2 } } },
      { $count: 'rooms' },
    ]),
    WorkOrder.countDocuments({ status: { $in: ['OPEN', 'ACCEPTED', 'IN_PROGRESS'] } }),
    Classroom.countDocuments({ isActive: true }),
    Booking.countDocuments({ date: today, status: 'CONFIRMED' }),
  ]);

  return {
    generatedAt: now.toISOString(),
    today,
    overdueComplaints,
    criticalIssues,
    unassignedIssues,
    repeatedFailureRooms: repeatedFailures[0]?.rooms || 0,
    openWorkOrders,
    totalClassrooms: classrooms,
    todaysConfirmedBookings: todaysBookings,
  };
};

const runCampusMonitoring = async (io) => {
  try {
    const metrics = await collectCampusMetrics();
    if (io) {
      io.to('role:admin').emit('campus:monitoringSummary', metrics);
      if (metrics.criticalIssues > 0 || metrics.overdueComplaints > 0) {
        io.to('role:admin').emit('campus:operationsAlert', {
          criticalIssues: metrics.criticalIssues,
          overdueComplaints: metrics.overdueComplaints,
          unassignedIssues: metrics.unassignedIssues,
        });
      }
    }
    return metrics;
  } catch (error) {
    console.error(`Campus monitoring failed: ${error.message}`);
    return null;
  }
};

const startCampusMonitoring = (io) => {
  runCampusMonitoring(io);
  const intervalMs = 15 * 60 * 1000;
  const interval = setInterval(() => runCampusMonitoring(io), intervalMs);
  const dailySummaryMs = 24 * 60 * 60 * 1000;
  const dailySummary = setInterval(async () => {
    const metrics = await collectCampusMetrics();
    if (io) io.to('role:admin').emit('campus:dailyOperationsSummary', metrics);
  }, dailySummaryMs);
  return { interval, dailySummary };
};

module.exports = { collectCampusMetrics, runCampusMonitoring, startCampusMonitoring };
