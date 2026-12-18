const mongoose = require('mongoose');

const FACILITY_CATEGORIES = [
  'Furniture',
  'Electrical',
  'Technology',
  'Climate Control',
  'Safety',
  'Laboratory Equipment',
];
const FACILITY_STATUSES = [
  'OPERATIONAL',
  'PARTIALLY_WORKING',
  'FAULTY',
  'UNDER_MAINTENANCE',
  'UNAVAILABLE',
  'REMOVED',
];

const maintenanceRecordSchema = new mongoose.Schema({
  date: { type: Date, default: Date.now },
  nextMaintenanceDate: { type: Date, default: null },
  note: { type: String, trim: true, maxlength: 1000 },
  issue: { type: mongoose.Schema.Types.ObjectId, ref: 'MaintenanceIssue', default: null },
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  verifiedAt: { type: Date, default: null },
});

const facilityAssetSchema = new mongoose.Schema({
  facilityName: { type: String, required: true, trim: true, maxlength: 120, index: true },
  category: { type: String, required: true, enum: FACILITY_CATEGORIES, index: true },
  description: { type: String, default: '', trim: true, maxlength: 1000 },
  department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
  building: { type: mongoose.Schema.Types.ObjectId, ref: 'Building', required: true, index: true },
  floor: { type: mongoose.Schema.Types.ObjectId, ref: 'Floor', required: true, index: true },
  classroom: { type: mongoose.Schema.Types.ObjectId, ref: 'Classroom', required: true, index: true },
  totalQuantity: { type: Number, required: true, min: 1, default: 1 },
  operationalQuantity: { type: Number, min: 0, default: 1 },
  faultyQuantity: { type: Number, min: 0, default: 0 },
  status: { type: String, enum: FACILITY_STATUSES, default: 'OPERATIONAL', index: true },
  condition: { type: String, default: 'Good', trim: true },
  installationDate: { type: Date, default: null },
  warrantyExpiry: { type: Date, default: null },
  lastMaintenanceDate: { type: Date, default: null },
  nextMaintenanceDate: { type: Date, default: null, index: true },
  images: [{ url: String, publicId: String }],
  maintenanceRecords: [maintenanceRecordSchema],
  failureCount: { type: Number, default: 0, min: 0 },
  isActive: { type: Boolean, default: true, index: true },
  removedAt: { type: Date, default: null },
}, { timestamps: true });

facilityAssetSchema.index({ classroom: 1, isActive: 1, status: 1 });
facilityAssetSchema.index({ status: 1, nextMaintenanceDate: 1 });
facilityAssetSchema.pre('validate', function validateQuantities(next) {
  if (this.operationalQuantity + this.faultyQuantity > this.totalQuantity) {
    this.invalidate('operationalQuantity', 'Operational and faulty quantities cannot exceed total quantity');
  }
  next();
});

module.exports = mongoose.model('FacilityAsset', facilityAssetSchema);
module.exports.FACILITY_CATEGORIES = FACILITY_CATEGORIES;
module.exports.FACILITY_STATUSES = FACILITY_STATUSES;
