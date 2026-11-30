import { Outlet } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import TopBar from '../components/TopBar';
import { MobileBottomNav, MobileHeader } from '../components/MobileNavigation';
import Dialer from '../components/Dialer';
import PostCallFollowUpPrompt from '../components/PostCallFollowUpPrompt';
import { useTelephonySync } from '../hooks/useTelephonySync';
import { useContactedReconciler } from '../hooks/useContactedReconciler';
import { useTaskReminders } from '../hooks/useTaskReminders';
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { logActivity } from '../lib/activityTracker';
import RequireProfileCompletion from '../components/RequireProfileCompletion';
import { useNotifications } from '../contexts/NotificationContext';

export default function MainLayout() {
  const location = useLocation();
  const lastTrackedPath = useRef('');
  const { playNav, playClick } = useNotifications();
  useTelephonySync(); // Mount Twilio event stream listener
  useContactedReconciler(); // Stamp contacts/companies with latest call data
  useTaskReminders(); // Raise bell reminders for due/overdue follow-ups

  useEffect(() => {
    const path = `${location.pathname}${location.search}`;
    if (lastTrackedPath.current === path) return;
    // Soft transition tone when switching tabs/pages (not on first load).
    if (lastTrackedPath.current !== '') playNav();
    lastTrackedPath.current = path;

    const label = location.pathname === '/'
      ? 'Dashboard'
      : location.pathname
        .split('/')
        .filter(Boolean)
        .map(part => part.replace(/-/g, ' '))
        .map(part => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' / ');

    void logActivity('page_view', `Viewed ${label}`, { path });
  }, [location.pathname, location.search, playNav]);

  // Soft tick on interactive clicks anywhere in the CRM. Only controls
  // that DO something get a sound — typing in inputs, selecting text and
  // scrolling stay silent, so it never turns into noise.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el || typeof el.closest !== 'function') return;
      if (el.closest('button, a, [role="button"], input[type="checkbox"], input[type="radio"], select, summary, [data-sound-click]')) {
        playClick();
      }
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [playClick]);

  return (
    <RequireProfileCompletion>
      <div
        className="flex h-[100dvh] overflow-hidden"
        style={{ background: 'var(--color-bg)' }}
      >
        <Sidebar />

        <div className="flex-1 flex flex-col min-w-0">
          <div className="hidden md:block"><TopBar /></div>
          <MobileHeader />

          <main
            className="flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar relative"
            style={{ background: 'var(--color-bg)' }}
          >
            <div key={window.location.pathname} className="page-transition min-h-full">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
      
      {/* Global Floating Dialer (Active Call Overlay) */}
      <Dialer />

      {/* Post-call "Set follow-up?" sheet — listens for the call_ended event */}
      <PostCallFollowUpPrompt />

      <MobileBottomNav />
    </RequireProfileCompletion>
  );
}
