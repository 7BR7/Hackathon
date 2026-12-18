const Building = require('../models/Building');
const Floor = require('../models/Floor');
const Classroom = require('../models/Classroom');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');

const listBuildings = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.activeOnly === 'true') filter.isActive = true;
  if (req.query.department) {
    const classroomBuildings = await Classroom.distinct('building', {
      department: req.query.department,
      isActive: true,
    });
    filter.$or = [
      { departments: req.query.department },
      { _id: { $in: classroomBuildings } },
    ];
  }

  const buildings = await Building.find(filter)
    .populate('departments', 'name shortName departmentCode')
    .sort({ name: 1 })
    .lean();

  res.json({ success: true, data: buildings });
});

const getBuilding = asyncHandler(async (req, res) => {
  const building = await Building.findById(req.params.id).populate(
    'departments',
    'name shortName departmentCode'
  );
  if (!building) throw new AppError('Building not found', 404);

  const [floors, classrooms] = await Promise.all([
    Floor.find({ building: building._id }).sort({ floorNumber: 1 }).lean(),
    Classroom.find({ building: building._id })
      .populate('department', 'name shortName')
      .populate('floor', 'floorNumber floorName')
      .sort({ roomNumber: 1 })
      .lean(),
  ]);

  res.json({ success: true, data: { ...building.toObject(), floors, classrooms } });
});

const createBuilding = asyncHandler(async (req, res) => {
  const building = await Building.create(req.body);
  const io = req.app.get('io');
  if (io) io.emit('building:created', { buildingId: building._id });
  res.status(201).json({ success: true, data: building });
});

const updateBuilding = asyncHandler(async (req, res) => {
  const building = await Building.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true,
  }).populate('departments', 'name shortName departmentCode');

  if (!building) throw new AppError('Building not found', 404);
  res.json({ success: true, data: building });
});

module.exports = { listBuildings, getBuilding, createBuilding, updateBuilding };
