import React, { useEffect, useState } from 'react';
import api from '../services/api';
import { useToastStore } from '../store/toastStore';
import IssueImages from '../components/IssueImages';

export default function AdminMaintenancePage() {
  const [issues, setIssues] = useState([]);
  const [staff, setStaff] = useState([]);
  const [selectedStaff, setSelectedStaff] = useState({});
  const [recommendations, setRecommendations] = useState({});
  const { addToast } = useToastStore();

  const load = () => {
    api.get('/maintenance').then((r) => setIssues(r.data.data || []));
    api.get('/users/maintenance-staff').then((r) => setStaff(r.data.data || []));
  };

  useEffect(() => {
    load();
    const handleNotification = (event) => {
      if (event.detail?.type === 'maintenance') load();
    };
    window.addEventListener('campus:notification-received', handleNotification);
    return () => window.removeEventListener('campus:notification-received', handleNotification);
  }, []);

  const handleAssign = async (issueId) => {
    const staffId = selectedStaff[issueId];
    if (!staffId) return;
    try {
      await api.patch(`/maintenance/${issueId}/assign`, { staffId });
      addToast('Staff assigned', 'success');
      load();
    } catch (err) {
      addToast(err.response?.data?.message || 'Assignment failed', 'error');
    }
  };

  const handleRecommendations = async (issueId) => {
    try {
      const { data } = await api.post('/ai/staff-recommendations', { issueId });
      setRecommendations((current) => ({ ...current, [issueId]: data.data.recommendations || [] }));
      addToast('Staff recommendations generated', 'success');
    } catch (err) {
      addToast(err.response?.data?.message || 'Could not generate recommendations', 'error');
    }
  };

  const handleApproveAssignment = async (issueId) => {
    const staffId = selectedStaff[issueId];
    if (!staffId) return;
    try {
      await api.post('/ai/staff-approval', { issueId, staffId, note: 'Approved through AI staff allocation workflow' });
      addToast('Assignment approved and work order created', 'success');
      load();
    } catch (err) {
      addToast(err.response?.data?.message || 'Assignment approval failed', 'error');
    }
  };

  const handleSafetyEvaluation = async (issueId) => {
    try {
      const { data } = await api.post('/ai/safety-review', { issueId });
      addToast(
        data.data.restrictRecommended
          ? 'Potential hazard flagged; restrict and inspect only after approval'
          : 'No deterministic restriction signal',
        data.data.restrictRecommended ? 'warning' : 'info'
      );
    } catch (err) {
      addToast(err.response?.data?.message || 'Safety review failed', 'error');
    }
  };

  const handleRestrict = async (issueId) => {
    try {
      await api.patch(`/maintenance/${issueId}/restrict`, { note: 'Potential hazard requires inspection' });
      addToast('Room restricted pending human inspection', 'success');
      load();
    } catch (err) {
      addToast(err.response?.data?.message || 'Restriction failed', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-bold text-slate-900">Maintenance & Work Orders</h2>
      <div className="space-y-3">
        {issues.map((i) => (
          <div key={i._id} className="card-enterprise p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <span className="font-mono text-xs font-semibold text-navy-700">{i.issueId}</span>
              <h3 className="font-medium text-slate-900">{i.description}</h3>
              <p className="text-xs text-slate-500">
                Room {i.classroom?.roomNumber} • {i.category} • {i.priority} • Status: {i.status}
              </p>
              <IssueImages photos={i.photos} repairEvidence={i.repairEvidence} />
            </div>
            <div className="flex items-center gap-2">
              <select
                className="input-field text-xs"
                value={selectedStaff[i._id] || i.assignedStaff?._id || ''}
                onChange={(e) => setSelectedStaff({ ...selectedStaff, [i._id]: e.target.value })}
              >
                <option value="">Assign Staff</option>
                {staff.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <button onClick={() => handleAssign(i._id)} className="btn-primary text-xs">
                Assign
              </button>
              <button onClick={() => handleRecommendations(i._id)} className="btn-secondary text-xs">
                AI Staff
              </button>
              <button onClick={() => handleSafetyEvaluation(i._id)} className="btn-secondary text-xs">
                Safety
              </button>
              <button onClick={() => handleRestrict(i._id)} className="btn-secondary text-xs">
                Restrict
              </button>
              {selectedStaff[i._id] && (
                <button onClick={() => handleApproveAssignment(i._id)} className="btn-primary text-xs">
                  Approve Assignment
                </button>
              )}
            </div>
            {recommendations[i._id]?.length > 0 && (
              <div className="w-full text-xs text-slate-600">
                Recommended: {recommendations[i._id].slice(0, 3).map((item) => `${item.name} (${item.score})`).join(', ')}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
