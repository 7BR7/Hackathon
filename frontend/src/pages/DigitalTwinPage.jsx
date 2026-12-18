import React, { useEffect, useState } from 'react';
import api from '../services/api';
import DigitalTwin from '../components/DigitalTwin';

export default function DigitalTwinPage() {
  const [buildings, setBuildings] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [departmentId, setDepartmentId] = useState('');
  const [buildingId, setBuildingId] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    api.get('/departments')
      .then(({ data }) => setDepartments(data.data || []))
      .catch((error) => setLoadError(error.response?.data?.message || 'Could not load departments.'));
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const query = new URLSearchParams({ activeOnly: 'true' });
    if (departmentId) query.set('department', departmentId);
    api.get(`/buildings?${query}`)
      .then(({ data }) => {
        if (!active) return;
        setLoadError('');
        const nextBuildings = data.data || [];
        setBuildings(nextBuildings);
        setBuildingId((current) =>
          nextBuildings.some((building) => building._id === current)
            ? current
            : nextBuildings[0]?._id || ''
        );
      })
      .catch((error) => {
        if (active) setLoadError(error.response?.data?.message || 'Could not load buildings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [departmentId]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">3D Digital Twin</h2>
          <p className="text-sm text-slate-500">Explore by department, building, floor, and classroom.</p>
        </div>
        {loadError && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {loadError}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Filter buildings by department"
            className="input-field max-w-[220px]"
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
          >
            <option value="">All departments</option>
            {departments.map((department) => (
              <option key={department._id} value={department._id}>{department.name}</option>
            ))}
          </select>
          <select
            aria-label="Select building"
            className="input-field max-w-[280px]"
            value={buildingId}
            onChange={(e) => setBuildingId(e.target.value)}
          >
            {buildings.map((building) => (
              <option key={building._id} value={building._id}>{building.name}</option>
            ))}
          </select>
        </div>
      </div>
      {loading ? (
        <div className="card-enterprise p-6 text-sm text-slate-500">Loading departments and buildings…</div>
      ) : buildingId ? (
        <DigitalTwin selectedBuildingId={buildingId} selectedDepartmentId={departmentId} />
      ) : (
        <div className="card-enterprise p-6 text-sm text-slate-600">
          No buildings have been added for this department yet. Add a building and floors in Buildings &amp; Floors, then register classrooms in Classroom Management.
        </div>
      )}
    </div>
  );
}
