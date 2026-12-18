const Floor = require('../models/Floor');
const Building = require('../models/Building');
const Classroom = require('../models/Classroom');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');

const listFloors = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.building) filter.building = req.query.building;
  if (req.query.activeOnly === 'true') filter.isActive = true;

  const floors = await Floor.find(filter)
    .populate('building', 'name buildingCode')
    .sort({ floorNumber: 1 })
    .lean();

  const roomCounts = await Classroom.aggregate([
    { $match: { isActive: true } },
    { $group: { _id: '$floor', count: { $sum: 1 } } },
  ]);
  const countMap = new Map(roomCounts.map((r) => [String(r._id), r.count]));

  const data = floors.map((f) => ({
    ...f,
    classroomCount: countMap.get(String(f._id)) || 0,
  }));

  res.json({ success: true, data });
});

const createFloor = asyncHandler(async (req, res) => {
  const building = await Building.findById(req.body.building).select('_id');
  if (!building) throw new AppError('Building not found', 404);
  const floor = await Floor.create(req.body);
  await Building.findByIdAndUpdate(floor.building, {
    $max: { numberOfFloors: floor.floorNumber + 1 },
  });
  const populated = await Floor.findById(floor._id).populate('building', 'name buildingCode');
  const io = req.app.get('io');
  if (io) io.emit('floor:created', { floorId: floor._id, buildingId: floor.building });
  res.status(201).json({ success: true, data: populated });
});

const updateFloor = asyncHandler(async (req, res) => {
  const floor = await Floor.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true,
  }).populate('building', 'name buildingCode');

  if (!floor) throw new AppError('Floor not found', 404);
  res.json({ success: true, data: floor });
});

module.exports = { listFloors, createFloor, updateFloor };
