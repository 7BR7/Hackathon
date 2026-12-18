const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const FacilityAsset = require('../src/models/FacilityAsset');

test('facility inventory cannot report more operational and faulty units than total', async () => {
  const asset = new FacilityAsset({
    facilityName: 'Projector',
    category: 'Technology',
    building: new mongoose.Types.ObjectId(),
    floor: new mongoose.Types.ObjectId(),
    classroom: new mongoose.Types.ObjectId(),
    totalQuantity: 2,
    operationalQuantity: 2,
    faultyQuantity: 1,
  });

  await assert.rejects(asset.validate(), /Operational and faulty quantities cannot exceed total quantity/);
});
