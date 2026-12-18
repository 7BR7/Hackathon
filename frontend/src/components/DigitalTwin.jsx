import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';
import { getSocket } from '../services/socket';

const STATUS_COLORS = {
  FREE: '#22c55e',
  BUSY: '#ef4444',
  RESERVED: '#eab308',
  MAINTENANCE: '#94a3b8',
};

const getFloorLayout = (classroomCount) => {
  const columns = Math.max(2, Math.min(8, Math.ceil(Math.sqrt(Math.max(classroomCount, 1) * 1.5))));
  const rows = Math.max(1, Math.ceil(classroomCount / columns));
  return {
    columns,
    rows,
    width: Math.max(8.8, columns * 1.7 + 1.8),
    depth: Math.max(5.8, rows * 1.5 + 2.4),
  };
};

function CameraRig({ target, focus, resetToken }) {
  const { camera } = useThree();
  const controls = useRef(null);
  const desired = useMemo(() => new THREE.Vector3(...target), [target]);
  const lookTarget = useMemo(() => new THREE.Vector3(...focus), [focus]);

  useEffect(() => {
    if (controls.current) {
      controls.current.target.copy(lookTarget);
      controls.current.update();
    }
  }, [resetToken, lookTarget]);

  useFrame(() => {
    if (!controls.current) return;
    camera.position.lerp(desired, 0.055);
    controls.current.target.lerp(lookTarget, 0.055);
    controls.current.update();
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enablePan
      enableDamping
      dampingFactor={0.08}
      minDistance={5}
      maxDistance={26}
    />
  );
}

function FloorBlock({ floor, selected, onSelect }) {
  const y = floor.floorNumber * 2.1;
  const { width, depth } = getFloorLayout(floor.classroomCount || 0);
  return (
    <group position={[0, y, 0]} onClick={(event) => { event.stopPropagation(); onSelect(floor); }}>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[width, 1.2, depth]} />
        <meshBasicMaterial color={selected ? '#2563eb' : '#bfdbfe'} />
      </mesh>
      <mesh position={[0, 0, depth / 2 + 0.06]}>
        <boxGeometry args={[width, 0.72, 0.12]} />
        <meshBasicMaterial color={selected ? '#1d4ed8' : '#60a5fa'} />
      </mesh>
      {Array.from({ length: Math.max(3, Math.min(8, Math.floor(width / 1.6))) }, (_, index) => {
        const x = -width / 2 + 0.8 + index * ((width - 1.6) / Math.max(2, Math.min(8, Math.floor(width / 1.6)) - 1));
        return (
        <mesh key={index} position={[x, 0.05, depth / 2 + 0.12]}>
          <boxGeometry args={[0.72, 0.48, 0.04]} />
          <meshBasicMaterial color="#e0f2fe" />
        </mesh>
        );
      })}
      <mesh position={[0, -0.61, 0]}>
        <boxGeometry args={[width + 0.35, 0.08, depth + 0.35]} />
        <meshBasicMaterial color="#64748b" />
      </mesh>
      <Html position={[0, 0.82, 0]} center distanceFactor={12}>
        <button
          type="button"
          onClick={(event) => { event.stopPropagation(); onSelect(floor); }}
          className={`whitespace-nowrap rounded-md px-2 py-1 text-xs font-bold shadow ${
            selected ? 'bg-navy-900 text-white' : 'bg-white text-slate-800'
          }`}
        >
          {floor.floorName} · {floor.classroomCount || 0} {floor.classroomCount === 1 ? 'room' : 'rooms'}
        </button>
      </Html>
    </group>
  );
}

function ClassroomTile({ classroom, status, selected, onSelect }) {
  const color = STATUS_COLORS[status] || STATUS_COLORS.MAINTENANCE;
  const roomWidth = classroom.roomWidth;
  const roomDepth = classroom.roomDepth;
  return (
    <group
      position={classroom.position}
      onClick={(event) => { event.stopPropagation(); onSelect(classroom); }}
    >
      <mesh castShadow>
        <boxGeometry args={[roomWidth, 0.32, roomDepth]} />
        <meshBasicMaterial
          color={color}
        />
      </mesh>
      <mesh position={[0, -0.17, 0]}>
        <boxGeometry args={[roomWidth + 0.12, 0.08, roomDepth + 0.12]} />
        <meshBasicMaterial color="#334155" />
      </mesh>
      <Html position={[0, 0.4, 0]} center distanceFactor={9}>
        <button
          type="button"
          aria-label={`View classroom ${classroom.roomNumber}`}
          onClick={(event) => { event.stopPropagation(); onSelect(classroom); }}
          className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold shadow ${
            selected ? 'bg-navy-900 text-white' : 'bg-white/95 text-slate-800'
          }`}
        >
          {classroom.roomNumber}
        </button>
      </Html>
    </group>
  );
}

function Scene({ floors, classrooms, selectedFloor, selectedClassroom, statuses, onFloor, onClassroom }) {
  const maxFloorNumber = floors.reduce((highest, floor) => Math.max(highest, floor.floorNumber || 0), 0);
  const highestFloorY = maxFloorNumber * 2.1;
  const target = selectedFloor
    ? [8, 6 + selectedFloor.floorNumber * 1.1, 9]
    : [13, Math.max(10, highestFloorY + 9), 15];
  const floorHeight = selectedFloor ? selectedFloor.floorNumber * 2.1 : 0;
  const focus = selectedFloor
    ? [0, floorHeight + 0.5, 0]
    : [0, highestFloorY / 2 + 0.6, 0];
  const { columns, rows, width, depth } = getFloorLayout(classrooms.length);

  const layout = classrooms.map((room, index) => ({
    ...room,
    position: [
      ((index % columns) - (columns - 1) / 2) * 1.7,
      floorHeight + 0.68,
      (Math.floor(index / columns) - (rows - 1) / 2) * 1.5,
    ],
    roomWidth: Math.min(1.48, (width - 1.8) / columns - 0.12),
    roomDepth: Math.min(1.25, (depth - 2.4) / rows - 0.12),
  }));

  return (
    <>
      <color attach="background" args={['#eef4fb']} />
      <ambientLight intensity={1.7} />
      <directionalLight position={[8, 12, 8]} intensity={2.2} castShadow />
      {!selectedFloor && floors.map((floor) => (
        <FloorBlock
          key={floor._id}
          floor={floor}
          selected={selectedFloor?._id === floor._id}
          onSelect={onFloor}
        />
      ))}
      {selectedFloor && layout.map((room) => (
        <ClassroomTile
          key={room._id}
          classroom={room}
          status={statuses[room._id] || 'MAINTENANCE'}
          selected={selectedClassroom?._id === room._id}
          onSelect={onClassroom}
        />
      ))}
      {selectedFloor && (
        <group position={[0, floorHeight, 0]}>
          <mesh receiveShadow position={[0, 0.25, 0]}>
            <boxGeometry args={[width, 0.22, depth]} />
            <meshBasicMaterial color="#f8fafc" />
          </mesh>
          <mesh position={[0, 0.82, -depth / 2 + 0.06]}>
            <boxGeometry args={[width, 1.15, 0.12]} />
            <meshBasicMaterial color="#cbd5e1" />
          </mesh>
          <mesh position={[-width / 2 + 0.06, 0.82, 0]}>
            <boxGeometry args={[0.12, 1.15, depth]} />
            <meshBasicMaterial color="#cbd5e1" />
          </mesh>
          <mesh position={[width / 2 - 0.06, 0.82, 0]}>
            <boxGeometry args={[0.12, 1.15, depth]} />
            <meshBasicMaterial color="#cbd5e1" />
          </mesh>
        </group>
      )}
      {!selectedFloor && (
        <mesh receiveShadow position={[0, -0.8, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[30, 30]} />
          <meshBasicMaterial color="#cbd5e1" />
        </mesh>
      )}
      <gridHelper args={[30, 30, '#94a3b8', '#dbe4ee']} position={[0, -0.75, 0]} />
      <CameraRig target={target} focus={focus} resetToken={selectedFloor?._id || 'building'} />
    </>
  );
}

function Fallback2D({ classrooms, statuses, onSelect }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-6">
      {classrooms.map((room) => (
        <button
          key={room._id}
          onClick={() => onSelect(room)}
          className="rounded-lg border p-4 text-left shadow-sm"
          style={{ borderLeft: `8px solid ${STATUS_COLORS[statuses[room._id]]}` }}
        >
          <div className="font-bold">{room.roomNumber}</div>
          <div className="text-xs text-slate-500">{statuses[room._id]}</div>
        </button>
      ))}
    </div>
  );
}

export default function DigitalTwin({ selectedBuildingId, selectedDepartmentId }) {
  const navigate = useNavigate();
  const [building, setBuilding] = useState(null);
  const [floors, setFloors] = useState([]);
  const [classrooms, setClassrooms] = useState([]);
  const [selectedFloor, setSelectedFloor] = useState(null);
  const [selectedClassroom, setSelectedClassroom] = useState(null);
  const [classroomDetails, setClassroomDetails] = useState(null);
  const [statuses, setStatuses] = useState({});
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [webglFailed, setWebglFailed] = useState(false);
  const [loadError, setLoadError] = useState('');

  const loadBuilding = async (resetSelection = true) => {
    if (!selectedBuildingId) return;
    try {
      const [buildingResponse, floorsResponse] = await Promise.all([
        api.get(`/buildings/${selectedBuildingId}`),
        api.get(`/floors?building=${selectedBuildingId}&activeOnly=true`),
      ]);
      setBuilding(buildingResponse.data.data);
      const currentFloors = floorsResponse.data.data || [];
      setFloors(currentFloors);
      if (resetSelection) {
        setSelectedFloor(null);
        setSelectedClassroom(null);
        setClassroomDetails(null);
        setClassrooms([]);
      } else {
        setSelectedFloor((current) =>
          current ? currentFloors.find((floor) => floor._id === current._id) || null : null
        );
      }
      setLoadError('');
    } catch (error) {
      setLoadError(error.response?.data?.message || 'Could not load building and floor data.');
    }
  };

  useEffect(() => { loadBuilding(); }, [selectedBuildingId]);

  const loadAvailability = async () => {
    if (!selectedFloor) return;
    const params = new URLSearchParams({
      floor: selectedFloor._id,
      date,
      startTime,
      endTime,
    });
    if (selectedDepartmentId) params.set('department', selectedDepartmentId);
    try {
      const { data } = await api.get(`/bookings/search-classrooms?${params}`);
      const rooms = data.data || [];
      setClassrooms(rooms);
      const nextStatuses = {};
      rooms.forEach((room) => {
        if (room.status === 'under_maintenance' || room.status === 'restricted') {
          nextStatuses[room._id] = 'MAINTENANCE';
        } else if (room.isAvailableForSlot) {
          nextStatuses[room._id] = 'FREE';
        } else if (room.liveStatus === 'ACTIVE') {
          nextStatuses[room._id] = 'BUSY';
        } else {
          nextStatuses[room._id] = 'RESERVED';
        }
      });
      setStatuses(nextStatuses);
    } catch (error) {
      setLoadError(error.response?.data?.message || 'Could not load classroom availability.');
    }
  };

  useEffect(() => { loadAvailability(); }, [selectedFloor, date, startTime, endTime, selectedDepartmentId]);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const refresh = (data) => {
      loadBuilding(false);
      loadAvailability();
      if (data?.classroomId && String(data.classroomId) === String(selectedClassroom?._id)) {
        const query = new URLSearchParams({ date, startTime, endTime });
        api.get(`/classrooms/${selectedClassroom._id}/availability?${query}`)
          .then(({ data: response }) => setClassroomDetails(response.data))
          .catch((error) => setLoadError(error.response?.data?.message || 'Could not refresh classroom facilities.'));
      }
    };
    socket.on('floor:created', refresh);
    socket.on('classroom:created', refresh);
    socket.on('classroom:availabilityChanged', refresh);
    socket.on('classroom:updated', refresh);
    socket.on('maintenance:statusChanged', refresh);
    socket.on('facility:updated', refresh);
    return () => {
      socket.off('floor:created', refresh);
      socket.off('classroom:created', refresh);
      socket.off('classroom:availabilityChanged', refresh);
      socket.off('classroom:updated', refresh);
      socket.off('maintenance:statusChanged', refresh);
      socket.off('facility:updated', refresh);
    };
  }, [selectedBuildingId, selectedFloor, date, startTime, endTime, selectedDepartmentId]);

  useEffect(() => {
    if (!selectedClassroom) {
      setClassroomDetails(null);
      return;
    }
    let active = true;
    const query = new URLSearchParams({ date, startTime, endTime });
    api.get(`/classrooms/${selectedClassroom._id}/availability?${query}`)
      .then(({ data }) => {
        if (active) setClassroomDetails(data.data);
      })
      .catch((error) => {
        if (active) setLoadError(error.response?.data?.message || 'Could not load classroom details.');
      });
    return () => { active = false; };
  }, [selectedClassroom, date, startTime, endTime]);

  const filteredClassrooms = classrooms.filter((room) => {
    const matchesSearch = !search || room.roomNumber.toLowerCase().includes(search.toLowerCase());
    const matchesStatus = !statusFilter || statuses[room._id] === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const selectFloor = (floor) => {
    setSelectedFloor(floor);
    setSelectedClassroom(null);
    setLoadError('');
  };

  const resetView = () => {
    setSelectedFloor(null);
    setSelectedClassroom(null);
  };

  return (
    <div className="grid min-h-[680px] grid-cols-1 xl:grid-cols-[1fr_320px] gap-4">
      <div className="card-enterprise overflow-hidden">
        {loadError && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
            {loadError}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <button className="btn-secondary" onClick={resetView}>Back to building</button>
          <select className="input-field max-w-[190px]" value={selectedFloor?._id || ''} onChange={(e) => {
            const floor = floors.find((item) => item._id === e.target.value);
            if (floor) selectFloor(floor);
          }}>
            <option value="">Select floor</option>
            {floors.map((floor) => <option key={floor._id} value={floor._id}>{floor.floorName}</option>)}
          </select>
          <input type="date" className="input-field max-w-[150px]" value={date} onChange={(e) => setDate(e.target.value)} />
          <input type="time" className="input-field max-w-[120px]" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          <input type="time" className="input-field max-w-[120px]" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          <input className="input-field max-w-[160px]" placeholder="Search classroom" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className="input-field max-w-[160px]" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            {Object.keys(STATUS_COLORS).map((status) => <option key={status} value={status}>{status}</option>)}
          </select>
          <button className="btn-secondary" onClick={resetView}>Reset view</button>
        </div>

        <div className="relative h-[590px]">
          {!floors.length ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center text-slate-600">
              <div className="text-lg font-semibold">No floors are registered for this building</div>
              <p className="mt-2 max-w-lg text-sm">
                Add floors under Buildings &amp; Floors, then register classrooms against those floors. They will appear here automatically.
              </p>
            </div>
          ) : webglFailed ? (
            <Fallback2D classrooms={filteredClassrooms} statuses={statuses} onSelect={setSelectedClassroom} />
          ) : (
            <Canvas
              shadows
              dpr={[1, 1.5]}
              camera={{ position: [13, 10, 15], fov: 42 }}
              onCreated={({ gl }) => gl.domElement.addEventListener('webglcontextlost', () => setWebglFailed(true))}
            >
              <Suspense fallback={null}>
                <Scene
                  floors={floors}
                  classrooms={filteredClassrooms}
                  selectedFloor={selectedFloor}
                  selectedClassroom={selectedClassroom}
                  statuses={statuses}
                  onFloor={selectFloor}
                  onClassroom={setSelectedClassroom}
                />
              </Suspense>
            </Canvas>
          )}
        </div>
        <div className="border-t px-4 py-2 text-xs text-slate-500">
          {building?.name || 'Building'}{selectedFloor ? ` / ${selectedFloor.floorName}` : ' / Building overview'}
          {selectedFloor ? ` · ${filteredClassrooms.length} classroom${filteredClassrooms.length === 1 ? '' : 's'}` : ` · ${floors.length} floors`}
        </div>
        <div className="flex gap-4 border-t px-4 py-3 text-xs font-medium">
          {Object.entries(STATUS_COLORS).map(([status, color]) => (
            <span key={status} className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: color }} />
              {status}
            </span>
          ))}
        </div>
      </div>

      {selectedClassroom ? (
        <aside className="card-enterprise h-fit p-5">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-xs uppercase tracking-wide text-slate-500">Classroom</div>
              <h3 className="text-xl font-bold text-slate-900">{selectedClassroom.roomNumber}</h3>
            </div>
            <button className="text-slate-400" onClick={() => setSelectedClassroom(null)}>×</button>
          </div>
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-slate-500">Department</dt><dd>{selectedClassroom.department?.name || 'Shared'}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">Building</dt><dd>{selectedClassroom.building?.name || building?.name}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">Floor</dt><dd>{selectedClassroom.floor?.floorName || selectedFloor?.floorName}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">Capacity</dt><dd>{selectedClassroom.capacity}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">Room type</dt><dd>{selectedClassroom.roomType?.replaceAll('_', ' ') || 'Classroom'}</dd></div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">Selected-time status</dt>
              <dd className="font-bold" style={{ color: STATUS_COLORS[classroomDetails?.status || statuses[selectedClassroom._id]] }}>
                {classroomDetails?.status || statuses[selectedClassroom._id] || 'Loading'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Facility inventory</dt>
              {classroomDetails?.facilities?.length ? classroomDetails.facilities.map((facility) => (
                <dd key={facility._id} className="mt-1 rounded bg-slate-50 p-2 text-xs">
                  <span className="font-semibold">{facility.facilityName}</span> · {facility.totalQuantity} total
                  <span className="block text-slate-500">{facility.operationalQuantity} operational · {facility.faultyQuantity} faulty · {facility.status}</span>
                  {facility.nextMaintenanceDate && <span className="block text-slate-500">Next maintenance: {new Date(facility.nextMaintenanceDate).toLocaleDateString()}</span>}
                </dd>
              )) : <dd className="mt-1 text-slate-500">{selectedClassroom.facilities?.join(', ') || 'No registered inventory'}</dd>}
            </div>
            <div><dt className="text-slate-500">Next available</dt><dd>{selectedClassroom.nextAvailableSlot || 'Not available'}</dd></div>
            <div className="border-t pt-2">
              <dt className="font-semibold text-slate-800">Booking for selected time</dt>
              {classroomDetails?.bookings?.length ? classroomDetails.bookings.map((booking) => (
                <dd key={booking._id || `${booking.date}-${booking.startTime}`} className="mt-1 text-slate-600">
                  {booking.startTime}–{booking.endTime}
                  {booking.purpose ? ` · ${booking.purpose}` : ' · Reserved'}
                </dd>
              )) : <dd className="mt-1 text-slate-500">No conflicting booking.</dd>}
            </div>
            {classroomDetails?.maintenanceDetailsVisible && (
              <div className="border-t pt-2">
                <dt className="font-semibold text-slate-800">Recent maintenance</dt>
                {classroomDetails.maintenanceIssues?.length ? classroomDetails.maintenanceIssues.map((issue) => (
                  <dd key={issue._id} className="mt-1 text-slate-600">
                    {issue.category} · {issue.priority} · {issue.status}
                  </dd>
                )) : <dd className="mt-1 text-slate-500">No recent maintenance issues.</dd>}
              </div>
            )}
          </dl>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <button
              className="btn-primary"
              disabled={(classroomDetails?.status || statuses[selectedClassroom._id]) === 'MAINTENANCE'}
              onClick={() => navigate(`/bookings/new?classroom=${selectedClassroom._id}&date=${date}&startTime=${startTime}&endTime=${endTime}`)}
            >
              Book
            </button>
            <button
              className="btn-secondary"
              onClick={() => navigate(`/report-issue?classroom=${selectedClassroom._id}`)}
            >
              Report issue
            </button>
          </div>
        </aside>
      ) : (
        <aside className="card-enterprise h-fit p-5">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Campus explorer</div>
          <h3 className="mt-1 text-lg font-bold text-slate-900">
            {selectedFloor ? selectedFloor.floorName : building?.name || 'Building'}
          </h3>
          <p className="mt-2 text-sm text-slate-600">
            {selectedFloor
              ? `${filteredClassrooms.length} classrooms on this floor. Select a colored classroom block to view its live status and details.`
              : 'Select a floor block in the model or use the floor selector. Floor and classroom geometry is generated from the records entered by administrators.'}
          </p>
          {selectedFloor && filteredClassrooms.length === 0 && (
            <p className="mt-3 rounded bg-slate-50 p-3 text-xs text-slate-500">
              No classrooms match this department and filter. Register rooms in Classroom Management to populate this floor.
            </p>
          )}
        </aside>
      )}
    </div>
  );
}
