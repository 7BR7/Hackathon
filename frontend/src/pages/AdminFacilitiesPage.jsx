import React, { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import api from '../services/api';
import { useToastStore } from '../store/toastStore';

const CATEGORIES = ['Furniture', 'Electrical', 'Technology', 'Climate Control', 'Safety', 'Laboratory Equipment'];
const STATUSES = ['OPERATIONAL', 'PARTIALLY_WORKING', 'FAULTY', 'UNDER_MAINTENANCE', 'UNAVAILABLE'];
const STATUS_STYLES = {
  OPERATIONAL: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  PARTIALLY_WORKING: 'border-amber-200 bg-amber-50 text-amber-800',
  FAULTY: 'border-red-200 bg-red-50 text-red-800',
  UNDER_MAINTENANCE: 'border-blue-200 bg-blue-50 text-blue-800',
  UNAVAILABLE: 'border-slate-300 bg-slate-100 text-slate-700',
};
const DEPARTMENTS = [
  ['Information Technology (IT)', 'IT'], ['Computer Technology (CT)', 'CT'],
  ['Electronics and Communication Engineering (ECE)', 'ECE'], ['Production Technology', 'PT'],
  ['Aeronautical Engineering', 'AE'], ['Rubber and Plastics Technology', 'RPT'],
];
const initialForm = { facilityName: '', category: CATEGORIES[0], description: '', department: '', building: '', floor: '', classroom: '', totalQuantity: 1, operationalQuantity: 1, faultyQuantity: 0, installationDate: '', warrantyExpiry: '', lastMaintenanceDate: '', nextMaintenanceDate: '' };
const label = (value) => String(value || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

export default function AdminFacilitiesPage() {
  const [data, setData] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [buildings, setBuildings] = useState([]);
  const [floors, setFloors] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [form, setForm] = useState(initialForm);
  const [filter, setFilter] = useState({ search: '', category: '', status: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [imageFiles, setImageFiles] = useState([]);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, limit: 50 });
  const { addToast } = useToastStore();
  const availableFloors = useMemo(() => floors.filter((item) => String(item.building?._id || item.building) === form.building), [floors, form.building]);
  const availableRooms = useMemo(() => rooms.filter((item) => String(item.building?._id || item.building) === form.building && String(item.floor?._id || item.floor) === form.floor), [rooms, form.building, form.floor]);

  const load = async () => {
    setLoading(true);
    try {
      const params = { page, limit: pagination.limit, ...Object.fromEntries(Object.entries(filter).filter(([, value]) => value)) };
      const [facilities, analytics] = await Promise.all([api.get('/facilities', { params }), api.get('/facilities/analytics')]);
      setData(facilities.data.data || []);
      setPagination((current) => ({ ...current, total: facilities.data.pagination?.total || 0 }));
      setMetrics(analytics.data.data);
    } catch (error) {
      addToast(error.response?.data?.message || 'Failed to load facility inventory', 'error');
    } finally { setLoading(false); }
  };
  useEffect(() => {
    Promise.all([api.get('/buildings'), api.get('/floors'), api.get('/classrooms'), api.get('/departments')])
      .then(([b, f, c, d]) => { setBuildings(b.data.data || []); setFloors(f.data.data || []); setRooms(c.data.data || []); setDepartments(d.data.data || []); })
      .catch((error) => addToast(error.response?.data?.message || 'Failed to load classroom location data', 'error'));
  }, []);
  useEffect(() => { load(); }, [filter.category, filter.status, page]);

  const setField = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const formData = new FormData();
      Object.entries({ ...form, totalQuantity: Number(form.totalQuantity), operationalQuantity: Number(form.operationalQuantity), faultyQuantity: Number(form.faultyQuantity), department: form.department || '', installationDate: form.installationDate || '', warrantyExpiry: form.warrantyExpiry || '', lastMaintenanceDate: form.lastMaintenanceDate || '', nextMaintenanceDate: form.nextMaintenanceDate || '' }).forEach(([key, value]) => formData.append(key, value));
      imageFiles.forEach((file) => formData.append('images', file));
      if (editingId) await api.put(`/facilities/${editingId}`, formData);
      else await api.post('/facilities', formData);
      addToast(editingId ? 'Facility updated' : 'Facility added to inventory', 'success');
      setForm(initialForm);
      setEditingId('');
      setImageFiles([]);
      load();
    } catch (error) { addToast(error.response?.data?.message || 'Failed to add facility', 'error'); }
    finally { setSaving(false); }
  };
  const updateStatus = async (id, status) => {
    try { await api.put(`/facilities/${id}/status`, { status }); addToast('Facility status updated', 'success'); load(); }
    catch (error) { addToast(error.response?.data?.message || 'Status update failed', 'error'); }
  };
  const verifyRepair = async (item) => {
    const inspectionNote = window.prompt(`Inspection note for ${item.facilityName}:`);
    if (!inspectionNote) return;
    try {
      await api.post(`/facilities/${item._id}/verify-repair`, { inspectionNote });
      addToast('Repair verified; facility returned to operational', 'success');
      load();
    } catch (error) { addToast(error.response?.data?.message || 'Repair verification failed', 'error'); }
  };
  const remove = async (id) => {
    if (!window.confirm('Deactivate this facility? Its history will be retained.')) return;
    try { await api.delete(`/facilities/${id}`); addToast('Facility deactivated', 'success'); load(); }
    catch (error) { addToast(error.response?.data?.message || 'Could not deactivate facility', 'error'); }
  };
  const edit = (item) => {
    setEditingId(item._id);
    setForm({ ...initialForm, ...Object.fromEntries(Object.keys(initialForm).map((key) => [key, item[key] ?? ''])), department: item.department?._id || '', building: item.building?._id || '', floor: item.floor?._id || '', classroom: item.classroom?._id || '', installationDate: item.installationDate?.slice(0, 10) || '', warrantyExpiry: item.warrantyExpiry?.slice(0, 10) || '', lastMaintenanceDate: item.lastMaintenanceDate?.slice(0, 10) || '', nextMaintenanceDate: item.nextMaintenanceDate?.slice(0, 10) || '' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const summary = metrics?.summary || {};
  const cards = [['Total facilities', summary.total], ['Operational', summary.operational], ['Faulty', summary.faulty], ['Under maintenance', summary.underMaintenance], ['Unavailable', summary.unavailable], ['Upcoming maintenance', summary.upcomingMaintenance], ['Overdue maintenance', summary.overdueMaintenance]];
  const statusChart = [
    { name: 'Operational', count: summary.operational || 0 },
    { name: 'Faulty', count: summary.faulty || 0 },
    { name: 'Under maintenance', count: summary.underMaintenance || 0 },
    { name: 'Upcoming', count: summary.upcomingMaintenance || 0 },
    { name: 'Overdue', count: summary.overdueMaintenance || 0 },
  ];

  return <section className="space-y-6">
    <header><h2 className="text-2xl font-bold text-slate-900">Facility Management</h2><p className="mt-1 text-sm text-slate-500">Register and monitor classroom equipment, maintenance schedules, and condition.</p></header>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">{cards.map(([name, value]) => <div key={name} className="card-enterprise p-4"><p className="text-xs text-slate-500">{name}</p><p className="mt-1 text-2xl font-bold text-slate-900">{value ?? '—'}</p></div>)}</div>
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="card-enterprise p-4"><h3 className="mb-3 font-semibold">Facilities by category</h3><div className="h-56"><ResponsiveContainer width="100%" height="100%"><BarChart data={metrics?.category || []}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" tick={{ fontSize: 10 }} /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="count" fill="#2563eb" /></BarChart></ResponsiveContainer></div></div>
      <div className="card-enterprise p-4"><h3 className="mb-3 font-semibold">Facilities by department</h3><div className="h-56"><ResponsiveContainer width="100%" height="100%"><BarChart data={metrics?.department || []}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" tick={{ fontSize: 10 }} /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="count" fill="#0f766e" /></BarChart></ResponsiveContainer></div></div>
    </div>
    <div className="card-enterprise p-4"><h3 className="mb-3 font-semibold">Condition and maintenance overview</h3><div className="h-56"><ResponsiveContainer width="100%" height="100%"><BarChart data={statusChart}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" tick={{ fontSize: 10 }} /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="count" fill="#d97706" /></BarChart></ResponsiveContainer></div></div>
    <form onSubmit={submit} className="card-enterprise grid grid-cols-1 gap-3 p-5 md:grid-cols-3">
      <h3 className="md:col-span-3 font-semibold">Register a facility</h3>
      <input required className="input-field" placeholder="Facility name" value={form.facilityName} onChange={(e) => setField('facilityName', e.target.value)} />
      <select className="input-field" value={form.category} onChange={(e) => setField('category', e.target.value)}>{CATEGORIES.map((x) => <option key={x}>{x}</option>)}</select>
      <select required className="input-field" value={form.building} onChange={(e) => setForm({ ...form, building: e.target.value, floor: '', classroom: '' })}><option value="">Select building</option>{buildings.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}</select>
      <select required className="input-field" value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value, classroom: '' })}><option value="">Select floor</option>{availableFloors.map((x) => <option key={x._id} value={x._id}>{x.floorName}</option>)}</select>
      <select required className="input-field" value={form.classroom} onChange={(e) => setField('classroom', e.target.value)}><option value="">Select classroom</option>{availableRooms.map((x) => <option key={x._id} value={x._id}>{x.roomNumber}</option>)}</select>
      <select className="input-field" value={form.department} onChange={(e) => setField('department', e.target.value)}><option value="">Shared / no department</option>{DEPARTMENTS.map(([name, short]) => { const match = departments.find((d) => d.shortName === short || d.departmentCode === short); return <option key={short} value={match?._id || ''} disabled={!match}>{name}</option>; })}</select>
      <input required type="number" min="1" className="input-field" placeholder="Total quantity" value={form.totalQuantity} onChange={(e) => setField('totalQuantity', e.target.value)} />
      <input type="number" min="0" className="input-field" placeholder="Operational quantity" value={form.operationalQuantity} onChange={(e) => setField('operationalQuantity', e.target.value)} />
      <input type="number" min="0" className="input-field" placeholder="Faulty quantity" value={form.faultyQuantity} onChange={(e) => setField('faultyQuantity', e.target.value)} />
      <input type="date" className="input-field" title="Installation date" value={form.installationDate} onChange={(e) => setField('installationDate', e.target.value)} />
      <input type="date" className="input-field" title="Warranty expiry" value={form.warrantyExpiry} onChange={(e) => setField('warrantyExpiry', e.target.value)} />
      <input type="date" className="input-field" title="Next maintenance date" value={form.nextMaintenanceDate} onChange={(e) => setField('nextMaintenanceDate', e.target.value)} />
      <input type="date" className="input-field" title="Last maintenance date" value={form.lastMaintenanceDate} onChange={(e) => setField('lastMaintenanceDate', e.target.value)} />
      <input type="file" multiple accept="image/jpeg,image/png,image/webp" className="input-field" onChange={(e) => setImageFiles(Array.from(e.target.files || []))} />
      <textarea className="input-field md:col-span-2" placeholder="Description" value={form.description} onChange={(e) => setField('description', e.target.value)} />
      <button disabled={saving} className="btn-primary disabled:opacity-50">{saving ? 'Saving…' : editingId ? 'Save changes' : 'Add facility'}</button>
      {editingId && <button type="button" className="btn-secondary" onClick={() => { setEditingId(''); setForm(initialForm); }}>Cancel edit</button>}
    </form>
    <div className="card-enterprise overflow-hidden">
      <div className="flex flex-col gap-3 border-b p-4 sm:flex-row"><input className="input-field" placeholder="Search facilities" value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && load()} /><select className="input-field" value={filter.category} onChange={(e) => setFilter({ ...filter, category: e.target.value })}><option value="">All categories</option>{CATEGORIES.map((x) => <option key={x}>{x}</option>)}</select><select className="input-field" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}><option value="">All statuses</option>{STATUSES.map((x) => <option key={x}>{x}</option>)}</select><button className="btn-primary" onClick={load}>Search</button></div>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{['Facility', 'Category', 'Classroom', 'Qty (operational/faulty)', 'Status', 'Next maintenance', 'Actions'].map((x) => <th className="px-4 py-3" key={x}>{x}</th>)}</tr></thead><tbody className="divide-y">{loading ? <tr><td className="p-6 text-center" colSpan="7">Loading inventory…</td></tr> : data.length ? data.map((item) => <tr key={item._id}><td className="px-4 py-3 font-medium">{item.facilityName}<p className="text-xs text-slate-500">{item.building?.name} · {item.floor?.floorName}</p></td><td className="px-4 py-3">{item.category}</td><td className="px-4 py-3">{item.classroom?.roomNumber || '—'}</td><td className="px-4 py-3">{item.totalQuantity} ({item.operationalQuantity}/{item.faultyQuantity})</td><td className="px-4 py-3"><select className={`rounded-full border px-2 py-1 text-xs font-medium ${STATUS_STYLES[item.status] || ''}`} value={item.status} onChange={(e) => updateStatus(item._id, e.target.value)}>{['OPERATIONAL', ...STATUSES.filter((status) => status !== 'OPERATIONAL')].map((x) => <option key={x}>{x}</option>)}</select></td><td className="px-4 py-3">{item.nextMaintenanceDate ? new Date(item.nextMaintenanceDate).toLocaleDateString() : '—'}</td><td className="space-x-2 whitespace-nowrap px-4 py-3"><button onClick={() => edit(item)} className="text-blue-700 hover:underline">Edit</button>{item.status === 'UNDER_MAINTENANCE' && <button onClick={() => verifyRepair(item)} className="text-emerald-700 hover:underline">Verify repair</button>}<button onClick={() => remove(item._id)} className="text-red-600 hover:underline">Deactivate</button></td></tr>) : <tr><td className="p-6 text-center text-slate-500" colSpan="7">No facilities found.</td></tr>}</tbody></table></div>
      <div className="flex items-center justify-between border-t p-3 text-sm text-slate-500"><span>{pagination.total} facility records</span><div className="flex gap-2"><button className="btn-secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><span className="px-2 py-2">Page {page}</span><button className="btn-secondary" disabled={page * pagination.limit >= pagination.total} onClick={() => setPage((value) => value + 1)}>Next</button></div></div>
    </div>
    {metrics?.failures?.length > 0 && <div className="card-enterprise p-4"><h3 className="font-semibold">Frequently failing facilities</h3><div className="mt-3 flex flex-wrap gap-2">{metrics.failures.map((item) => <span className="rounded-full bg-amber-50 px-3 py-1 text-xs text-amber-900" key={item._id}>{item.facilityName}: {item.failureCount} reports</span>)}</div></div>}
  </section>;
}
