import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Search,
  QrCode,
  AlertTriangle,
  CalendarCheck,
  Building2,
  Layers,
  DoorOpen,
  Users,
  Wrench,
  BarChart3,
  LogOut,
  Menu,
  X,
  Bell,
  GraduationCap,
  Box,
  Bot,
  Boxes,
} from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import { useToastStore } from '../store/toastStore';
import { connectSocket } from '../services/socket';
import api from '../services/api';

const NAV_BY_ROLE = {
  student: [
    { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard },
    { label: 'Classroom Search', to: '/classrooms', icon: Search },
    { label: 'QR Scanner', to: '/qr-scanner', icon: QrCode },
    { label: '3D Digital Twin', to: '/digital-twin', icon: Box },
    { label: 'Report Issue', to: '/report-issue', icon: AlertTriangle },
    { label: 'My Complaints', to: '/complaints', icon: Wrench },
    { label: 'My Bookings', to: '/bookings', icon: CalendarCheck },
  ],
  faculty: [
    { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard },
    { label: 'Classroom Search', to: '/classrooms', icon: Search },
    { label: 'New Booking', to: '/bookings/new', icon: CalendarCheck },
    { label: 'My Reservations', to: '/bookings', icon: DoorOpen },
    { label: 'Report Issue', to: '/report-issue', icon: AlertTriangle },
  ],
  maintenance: [
    { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard },
    { label: 'Assigned Tasks', to: '/maintenance/tasks', icon: Wrench },
    { label: 'QR Scanner', to: '/qr-scanner', icon: QrCode },
    { label: '3D Digital Twin', to: '/digital-twin', icon: Box },
  ],
  admin: [
    { label: 'Admin Dashboard', to: '/dashboard', icon: LayoutDashboard },
    { label: 'Departments', to: '/admin/departments', icon: GraduationCap },
    { label: 'Buildings & Floors', to: '/admin/buildings', icon: Building2 },
    { label: 'Classrooms', to: '/admin/classrooms', icon: DoorOpen },
    { label: 'Bookings', to: '/bookings', icon: CalendarCheck },
    { label: 'Maintenance', to: '/admin/maintenance', icon: Wrench },
    { label: 'Facility Management', to: '/admin/facilities', icon: Boxes },
    { label: 'Users & Staff', to: '/admin/users', icon: Users },
    { label: 'Analytics', to: '/admin/analytics', icon: BarChart3 },
    { label: '3D Digital Twin', to: '/digital-twin', icon: Box },
    { label: 'AI Command Center', to: '/admin/command-center', icon: Bot },
  ],
};

export default function Layout({ children }) {
  const { user, token, logout } = useAuthStore();
  const { toasts, addToast, removeToast } = useToastStore();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!token) {
      setNotifications([]);
      return;
    }
    let active = true;
    api.get('/notifications')
      .then((response) => {
        if (active) setNotifications(response.data.data || []);
      })
      .catch((error) => {
        console.error('Failed to load notifications:', error);
        addToast('Could not load notifications', 'error');
      });
    return () => {
      active = false;
    };
  }, [token, addToast]);

  useEffect(() => {
    if (!token) return;
    const socket = connectSocket(token);
    socket.on('booking:created', () => addToast('New classroom booking created', 'info'));
    socket.on('booking:cancelled', () => addToast('A classroom booking was cancelled', 'info'));
    socket.on('booking:expired', () => addToast('A pending classroom booking expired', 'info'));
    socket.on('booking:completed', () => addToast('A classroom booking ended; room availability is refreshed', 'info'));
    const bookingEvents = ['booking:created', 'booking:pending', 'booking:approved', 'booking:cancelled', 'booking:rejected', 'booking:completed', 'booking:expired'];
    const notifyBookingViews = () => window.dispatchEvent(new Event('campus:booking-updated'));
    bookingEvents.forEach((event) => socket.on(event, notifyBookingViews));
    const handleNewNotification = (notification) => {
      setNotifications((current) => [
        notification,
        ...current.filter((item) => item._id !== notification._id),
      ].slice(0, 30));
      window.dispatchEvent(new CustomEvent('campus:notification-received', { detail: notification }));
      addToast(notification.title, 'info');
    };
    socket.on('notification:new', handleNewNotification);
    socket.on('maintenance:statusChanged', (d) =>
      addToast(`Maintenance status updated to ${d.status}`, 'success')
    );
    socket.on('campus:operationsAlert', (data) =>
      addToast(`${data.criticalIssues} critical issues and ${data.overdueComplaints} overdue complaints`, 'warning')
    );
    socket.on('booking:approvalRequired', (data) =>
      addToast(`Booking ${data.booking?.bookingCode || ''} requires approval`, 'warning')
    );
    socket.on('maintenance:safetyAlert', () =>
      addToast('Potential safety hazard requires administrator review', 'warning')
    );
    return () => {
      socket.off('booking:created');
      socket.off('booking:cancelled');
      socket.off('booking:expired');
      socket.off('booking:completed');
      bookingEvents.forEach((event) => socket.off(event, notifyBookingViews));
      socket.off('notification:new', handleNewNotification);
      socket.off('maintenance:statusChanged');
      socket.off('campus:operationsAlert');
      socket.off('booking:approvalRequired');
      socket.off('maintenance:safetyAlert');
    };
  }, [token, addToast]);

  const unreadNotifications = notifications.filter((notification) => !notification.isRead).length;

  const handleNotificationClick = async (notification) => {
    if (!notification.isRead) {
      try {
        await api.patch(`/notifications/${notification._id}/read`);
        setNotifications((current) => current.map((item) => (
          item._id === notification._id ? { ...item, isRead: true } : item
        )));
      } catch (error) {
        console.error('Failed to mark notification as read:', error);
        addToast('Could not update notification', 'error');
      }
    }
    setNotificationsOpen(false);
    if (notification.link) navigate(notification.link);
  };

  const navItems = NAV_BY_ROLE[user?.role] || NAV_BY_ROLE.student;

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-navy-950 text-slate-100 transform transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        } flex flex-col`}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-navy-800">
          <div>
            <div className="text-lg font-bold tracking-tight text-white">CampusIQ</div>
            <div className="text-[11px] text-navy-300">MIT, Anna University</div>
          </div>
          <button className="lg:hidden text-slate-300" onClick={() => setSidebarOpen(false)}>
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setSidebarOpen(false)}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'bg-navy-700 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-navy-900 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-navy-800 p-4">
          <div className="text-sm font-medium text-white truncate">{user?.name}</div>
          <div className="text-xs text-navy-300 capitalize mb-3">
            {user?.role} {user?.department?.shortName ? `• ${user.department.shortName}` : ''}
          </div>
          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-2 rounded-lg bg-navy-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-navy-800 transition"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 flex items-center justify-between bg-white border-b border-slate-200 px-4 sm:px-6 py-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden rounded-lg p-2 text-slate-600 hover:bg-slate-100"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="text-sm sm:text-base font-semibold text-slate-800">
              Madras Institute of Technology — Smart Campus
            </h1>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-flex items-center rounded-full bg-navy-50 px-2.5 py-1 text-xs font-medium text-navy-700 capitalize">
              {user?.role}
            </span>
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((open) => !open)}
                className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100"
                aria-label={`Notifications${unreadNotifications ? `, ${unreadNotifications} unread` : ''}`}
                aria-expanded={notificationsOpen}
              >
                <Bell className="h-5 w-5" />
                {unreadNotifications > 0 && (
                  <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-5 text-white">
                    {unreadNotifications > 99 ? '99+' : unreadNotifications}
                  </span>
                )}
              </button>
              {notificationsOpen && (
                <div className="absolute right-0 top-full z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
                  <div className="border-b border-slate-100 px-4 py-3 font-semibold text-slate-900">
                    Notifications
                  </div>
                  <div className="max-h-96 overflow-y-auto">
                    {notifications.length ? notifications.map((notification) => (
                      <button
                        key={notification._id}
                        type="button"
                        onClick={() => handleNotificationClick(notification)}
                        className={`block w-full border-b border-slate-100 px-4 py-3 text-left hover:bg-slate-50 ${
                          notification.isRead ? '' : 'bg-blue-50/60'
                        }`}
                      >
                        <span className="block text-sm font-medium text-slate-900">{notification.title}</span>
                        <span className="mt-1 block text-xs text-slate-600">{notification.message}</span>
                        <span className="mt-1 block text-[11px] text-slate-400">
                          {new Date(notification.createdAt).toLocaleString()}
                        </span>
                      </button>
                    )) : (
                      <p className="px-4 py-6 text-center text-sm text-slate-500">No notifications yet.</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>

      {/* Toast Notifications */}
      <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm">
        {toasts.map((t) => (
          <div
            key={t.id}
            onClick={() => removeToast(t.id)}
            className={`cursor-pointer rounded-lg px-4 py-3 text-sm font-medium text-white shadow-lg transition ${
              t.type === 'error'
                ? 'bg-red-600'
                : t.type === 'success'
                ? 'bg-emerald-600'
                : t.type === 'warning'
                ? 'bg-amber-600'
                : 'bg-navy-700'
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}
