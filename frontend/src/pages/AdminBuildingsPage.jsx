import React, { useEffect, useState } from 'react';
import api from '../services/api';
import { useToastStore } from '../store/toastStore';

export default function AdminBuildingsPage() {
  const [buildings, setBuildings] = useState([]);
  const [floors, setFloors] = useState([]);
  const [floorForms, setFloorForms] = useState({});
  const [name, setName] = useState('');
  const [buildingCode, setBuildingCode] = useState('');
  const [numberOfFloors, setNumberOfFloors] = useState(2);
  const { addToast } = useToastStore();

  const load = async () => {
    try {
      const [buildingResponse, floorResponse] = await Promise.all([
        api.get('/buildings'),
        api.get('/floors'),
      ]);
      setBuildings(buildingResponse.data.data || []);
      setFloors(floorResponse.data.data || []);
    } catch (err) {
      addToast(err.response?.data?.message || 'Failed to load buildings and floors', 'error');
    }
  };
  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      await api.post('/buildings', { name, buildingCode, numberOfFloors: Number(numberOfFloors), isDemoData: false });
      addToast('Building created', 'success');
      setName('');
      setBuildingCode('');
      load();
    } catch (err) {
      addToast(err.response?.data?.message || 'Failed to create building', 'error');
    }
  };

  const handleAddFloor = async (event, buildingId) => {
    event.preventDefault();
    const form = floorForms[buildingId] || {};
    if (!form.floorName?.trim() || form.floorNumber === undefined || form.floorNumber === '') return;
    try {
      await api.post('/floors', {
        building: buildingId,
        floorName: form.floorName.trim(),
        floorNumber: Number(form.floorNumber),
      });
      addToast('Floor added to building', 'success');
      setFloorForms((current) => ({ ...current, [buildingId]: { floorName: '', floorNumber: form.floorNumber } }));
      load();
    } catch (err) {
      addToast(err.response?.data?.message || 'Failed to add floor', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-bold text-slate-900">Buildings & Floors</h2>

      <form onSubmit={handleCreate} className="card-enterprise p-5 grid grid-cols-1 sm:grid-cols-4 gap-3">
        <input
          required
          placeholder="Building Name"
          className="input-field"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          required
          placeholder="Code (e.g. IT-BLK)"
          className="input-field"
          value={buildingCode}
          onChange={(e) => setBuildingCode(e.target.value)}
        />
        <input
          type="number"
          min={1}
          max={20}
          className="input-field"
          value={numberOfFloors}
          onChange={(e) => setNumberOfFloors(e.target.value)}
        />
        <button type="submit" className="btn-primary">
          Add Building
        </button>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {buildings.map((b) => (
          <div key={b._id} className="card-enterprise p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-900">{b.name}</h3>
              <span className="font-mono text-xs bg-slate-100 px-2 py-1 rounded">{b.buildingCode}</span>
            </div>
            <p className="text-xs text-slate-500 mt-1">Floors: {b.numberOfFloors}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {floors.filter((floor) => String(floor.building?._id || floor.building) === b._id).map((floor) => (
                <span key={floor._id} className="rounded-full bg-blue-50 px-2.5 py-1 text-xs text-blue-800">
                  {floor.floorName} · Level {floor.floorNumber}
                </span>
              ))}
            </div>
            <form onSubmit={(event) => handleAddFloor(event, b._id)} className="mt-4 grid grid-cols-[1fr_110px_auto] gap-2">
              <input
                required
                className="input-field text-sm"
                placeholder="Floor name"
                value={floorForms[b._id]?.floorName || ''}
                onChange={(event) => setFloorForms((current) => ({
                  ...current,
                  [b._id]: { ...current[b._id], floorName: event.target.value },
                }))}
              />
              <input
                required
                type="number"
                min={0}
                className="input-field text-sm"
                aria-label={`Floor number for ${b.name}`}
                value={floorForms[b._id]?.floorNumber ?? ''}
                onChange={(event) => setFloorForms((current) => ({
                  ...current,
                  [b._id]: { ...current[b._id], floorNumber: event.target.value },
                }))}
              />
              <button type="submit" className="btn-secondary text-xs">Add Floor</button>
            </form>
          </div>
        ))}
      </div>
    </div>
  );
}
