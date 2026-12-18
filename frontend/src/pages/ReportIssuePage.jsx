import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../services/api';
import { useToastStore } from '../store/toastStore';

const CATEGORIES = [
  'Electrical',
  'Plumbing',
  'Furniture',
  'HVAC',
  'Projector and IT equipment',
  'Structural damage',
  'Cleaning',
  'Other',
];

export default function ReportIssuePage() {
  const [searchParams] = useSearchParams();
  const [classrooms, setClassrooms] = useState([]);
  const [facilities, setFacilities] = useState([]);
  const [facility, setFacility] = useState('');
  const [classroom, setClassroom] = useState(searchParams.get('classroom') || '');
  const [category, setCategory] = useState('Electrical');
  const [priority, setPriority] = useState('Medium');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const { addToast } = useToastStore();
  const navigate = useNavigate();

  useEffect(() => {
    api.get('/classrooms?limit=100').then((r) => setClassrooms(r.data.data || []));
  }, []);
  useEffect(() => {
    if (!classroom) { setFacilities([]); setFacility(''); return; }
    api.get(`/classrooms/${classroom}/facilities`).then((r) => setFacilities(r.data.data || []))
      .catch((err) => addToast(err.response?.data?.message || 'Could not load classroom facilities', 'error'));
    setFacility('');
  }, [classroom]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('classroom', classroom);
      if (facility) formData.append('facility', facility);
      formData.append('category', category);
      formData.append('priority', priority);
      formData.append('description', description);
      for (const file of photos) {
        formData.append('photos', file);
      }
      const { data } = await api.post('/maintenance', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      addToast(`Issue ${data.data.issueId} submitted`, 'success');
      navigate('/complaints');
    } catch (err) {
      addToast(err.response?.data?.message || 'Failed to submit issue', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const analyzePhotos = async () => {
    if (!photos.length) {
      addToast('Select at least one photograph first', 'error');
      return;
    }
    setAnalyzing(true);
    try {
      const formData = new FormData();
      formData.append('classroom', classroom);
      for (const file of photos) formData.append('photos', file);
      const { data } = await api.post('/ai/vision', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setAnalysis(data.data);
      if (CATEGORIES.includes(data.data.category)) setCategory(data.data.category);
      if (['Low', 'Medium', 'High', 'Critical'].includes(data.data.priority)) setPriority(data.data.priority);
      if (data.data.description) setDescription(data.data.description);
      addToast('AI suggestions are ready for your review', 'success');
    } catch (err) {
      addToast(err.response?.data?.message || 'Vision analysis unavailable', 'error');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <h2 className="text-xl font-bold text-slate-900">Report Maintenance Issue</h2>
      <form onSubmit={handleSubmit} className="card-enterprise p-6 space-y-4">
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">Classroom</label>
          <select
            required
            className="input-field"
            value={classroom}
            onChange={(e) => setClassroom(e.target.value)}
          >
            <option value="">Select Classroom</option>
            {classrooms.map((c) => (
              <option key={c._id} value={c._id}>
                {c.roomNumber} — {c.building?.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-4">
          {facilities.length > 0 && <div className="col-span-2">
            <label className="mb-1 block text-sm font-medium text-slate-700">Specific facility (optional)</label>
            <select className="input-field" value={facility} onChange={(e) => setFacility(e.target.value)}>
              <option value="">General classroom issue</option>
              {facilities.map((item) => <option key={item._id} value={item._id}>{item.facilityName} · {item.status}</option>)}
            </select>
          </div>}
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Category</label>
            <select
              className="input-field"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Priority</label>
            <select
              className="input-field"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
            >
              <option value="Low">Low</option>
              <option value="Medium">Medium</option>
              <option value="High">High</option>
              <option value="Critical">Critical</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">Description</label>
          <textarea
            required
            rows={4}
            className="input-field"
            placeholder="Describe the issue clearly..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">
            Photographs (max 5, JPEG/PNG/WebP)
          </label>
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => setPhotos(Array.from(e.target.files || []))}
            className="text-sm text-slate-600"
          />
          {photos.length > 0 && (
            <button type="button" className="btn-secondary mt-2" onClick={analyzePhotos} disabled={analyzing}>
              {analyzing ? 'Analyzing...' : 'Analyze with Vision Agent'}
            </button>
          )}
        </div>

        {analysis && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-slate-700">
            <div className="font-semibold">Vision suggestion — requires your review</div>
            <div className="mt-1">Safety concern: {analysis.safety_concern ? 'Possible' : 'Not indicated'} (human review required)</div>
            <div>Confidence: {typeof analysis.confidence === 'number' ? `${Math.round(analysis.confidence * 100)}%` : 'Unavailable'}</div>
          </div>
        )}

        <button type="submit" disabled={submitting} className="btn-primary">
          {submitting ? 'Submitting...' : 'Submit Complaint'}
        </button>
      </form>
    </div>
  );
}
