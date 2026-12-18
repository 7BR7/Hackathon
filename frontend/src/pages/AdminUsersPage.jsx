import React, { useEffect, useState } from 'react';
import api from '../services/api';

export default function AdminUsersPage() {
  const [users, setUsers] = useState([]);
  const students = users.filter((user) => user.role === 'student');
  const staff = users.filter((user) => user.role !== 'student');

  useEffect(() => {
    api.get('/users').then((r) => setUsers(r.data.data || []));
  }, []);

  const renderUsersTable = (groupUsers) => (
    <div className="card-enterprise overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 border-b border-slate-200">
          <tr>
            <th className="px-4 py-3">Name</th>
            <th className="px-4 py-3">Email</th>
            <th className="px-4 py-3">Role</th>
            <th className="px-4 py-3">Department</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {groupUsers.length ? (
            groupUsers.map((user) => (
              <tr key={user._id}>
                <td className="px-4 py-3 font-medium">{user.name}</td>
                <td className="px-4 py-3">{user.email}</td>
                <td className="px-4 py-3 capitalize">{user.role}</td>
                <td className="px-4 py-3">{user.department?.shortName || '-'}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td className="px-4 py-6 text-center text-slate-500" colSpan={4}>
                No users in this group.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Registered Users</h2>
        <p className="mt-1 text-sm text-slate-500">
          Students and staff are listed separately by role.
        </p>
      </div>
      <section className="space-y-3">
        <h3 className="text-lg font-semibold text-slate-900">
          Students <span className="text-sm font-normal text-slate-500">({students.length})</span>
        </h3>
        {renderUsersTable(students)}
      </section>
      <section className="space-y-3">
        <h3 className="text-lg font-semibold text-slate-900">
          Staff <span className="text-sm font-normal text-slate-500">({staff.length})</span>
        </h3>
        {renderUsersTable(staff)}
      </section>
    </div>
  );
}
