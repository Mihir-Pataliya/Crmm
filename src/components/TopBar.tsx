import { useState, useRef, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Bell, HelpCircle,
  Briefcase, ChevronDown, LogOut, User, Command,
  Mail, Phone, MessageSquare, Calendar, AlertTriangle,
  Volume2, VolumeX, Trash2, Check, CheckSquare, UsersRound
} from 'lucide-react';
import { toast } from '../lib/toast';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { useNavigate } from 'react-router-dom';
import { useNotifications } from '../contexts/NotificationContext';
import GlobalSearch from './GlobalSearch';
import FloatingKeypad from './FloatingKeypad';

const formatTimeAgo = (isoString: string) => {
  const date = new Date(isoString);
  const seconds = Math.floor((new Date().getTime() - date.getTime()) / 1000);

  if (seconds < 0) return 'Just now';
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

export default function TopBar() {
  const { user, logout } = useAuth();
  const { role, isAdmin } = useRole();
  const navigate = useNavigate();
  const { notifications, unreadCount, sessionReadIds, markAsRead, markAllAsRead, clearAll, isMuted, setIsMuted } = useNotifications();
  const location = useLocation();
  
  const [isUserOpen, setIsUserOpen]     = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const notificationsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (notificationsRef.current && !notificationsRef.current.contains(e.target as Node)) {
        setIsNotificationsOpen(false);
      }
      
      const userMenuButton = document.getElementById('user-menu-btn');
      const userMenuDropdown = document.getElementById('user-menu-dropdown');
      if (
        userMenuButton && !userMenuButton.contains(e.target as Node) &&
        userMenuDropdown && !userMenuDropdown.contains(e.target as Node)
      ) {
        setIsUserOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Close dropdown overlays when route changes, to prevent stuck full-screen click-catchers.
  // Schedule state updates to avoid "setState synchronously within an effect" lint error.
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      setIsUserOpen(false);
    });

    return () => cancelAnimationFrame(raf);
  }, [location.pathname]);

  useEffect(() => {
    const handleNavigate = (event: Event) => {
      const custom = event as CustomEvent<string>;
      if (typeof custom.detail === 'string' && custom.detail) {
        navigate(custom.detail);
      }
    };
    window.addEventListener('crm:navigate', handleNavigate);
    return () => window.removeEventListener('crm:navigate', handleNavigate);
  }, [navigate]);

  const handleLogout = async () => {
    setIsLoggingOut(true);
    setIsUserOpen(false);
    try {
      await logout();
    } catch (err) {
      console.warn('[TopBar] Logout error:', err);
    } finally {
      setIsLoggingOut(false);
      navigate('/login', { replace: true });
      window.location.replace('/login');
    }
  };

  const initials = user?.displayName
    ? user.displayName.split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2)
    : user?.email?.slice(0, 2).toUpperCase() || 'U';

  const avatarGradient =
    role === 'admin'         ? 'linear-gradient(135deg, #f97316 0%, #dc2626 100%)' :
    role === 'team_lead'     ? 'linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%)' :
    role === 'sales_rep'     ? 'linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%)' :
    role === 'support_agent' ? 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)' :
                               'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)';

  return (
    <>
      <header
        className="sticky top-0 z-50 flex items-center flex-shrink-0 h-[58px] pl-6 pr-5 bg-white/90 backdrop-blur-xl border-b border-slate-200 shadow-sm gap-4"
      >
        {/* ── Left Spacer ── */}
        <div style={{ flex: 1 }} className="hidden lg:block"></div>

        {/* ── Center: Search + Dialer ── */}
        <div className="flex items-center justify-center" style={{ flex: 2, gap: 12, minWidth: 0 }}>
          <div style={{ flex: 1, maxWidth: 380, minWidth: 200 }}>
            {user && <GlobalSearch />}
          </div>
          
          {user && <FloatingKeypad />}
        </div>

        {/* ── Right: Actions ── */}
        <div className="flex items-center justify-end" style={{ flex: 1, gap: 8 }}>
          {/* ── Divider ── */}
          <div style={{ width: 1, height: 22, background: 'rgba(0,0,0,0.1)', margin: '0 2px' }} />

          {/* ── Help ── */}
          <button
            onClick={() => navigate('/help')}
            style={{
              width: 34, height: 34, borderRadius: 10,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: '#94a3b8', background: 'transparent',
              border: 'none', cursor: 'pointer',
              transition: 'background 0.15s, color 0.15s',
            }}
            onMouseEnter={e => { e.currentTarget.style.background = '#f1f5f9'; e.currentTarget.style.color = '#475569'; }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#94a3b8'; }}
            title="Help"
          >
            <HelpCircle size={18} />
          </button>

          {/* ── Notifications ── */}
          <div className="relative" ref={notificationsRef}>
            <button
              onClick={() => setIsNotificationsOpen(v => !v)}
              style={{
                width: 34, height: 34, borderRadius: 10,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: isNotificationsOpen ? '#475569' : '#94a3b8',
                background: isNotificationsOpen ? '#f1f5f9' : 'transparent',
                border: 'none', cursor: 'pointer',
                transition: 'background 0.15s, color 0.15s',
                position: 'relative',
              }}
              onMouseEnter={e => {
                if (!isNotificationsOpen) {
                  e.currentTarget.style.background = '#f1f5f9';
                  e.currentTarget.style.color = '#475569';
                }
              }}
              onMouseLeave={e => {
                if (!isNotificationsOpen) {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.color = '#94a3b8';
                }
              }}
              title="Notifications"
            >
              <Bell size={18} />
              {unreadCount > 0 && (
                <span
                  style={{
                    position: 'absolute', top: 5, right: 5,
                    minWidth: 14, height: 14, borderRadius: 7,
                    background: '#ef4444',
                    border: '1.5px solid #fff',
                    color: '#fff', fontSize: 8, fontWeight: 900,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    padding: '0 3px'
                  }}
                >
                  {unreadCount}
                </span>
              )}
            </button>

            {isNotificationsOpen && (
              <>
                <div
                  className="absolute z-50 fade-up"
                  style={{
                    top: 'calc(100% + 8px)',
                    right: 0,
                    width: 360,
                    background: '#fff',
                    border: '1px solid rgba(0,0,0,0.08)',
                    borderRadius: 16,
                    boxShadow: '0 8px 32px rgba(0,0,0,0.12), 0 2px 8px rgba(0,0,0,0.06)',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                  }}
                >
                  {/* Header */}
                  <div
                    style={{
                      padding: '12px 16px',
                      borderBottom: '1px solid #f1f5f9',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      background: '#fafafa',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <span style={{ fontSize: 13, fontWeight: 800, color: '#0f172a' }}>Notifications</span>
                      {unreadCount > 0 && (
                        <span
                          style={{
                            background: '#f97316',
                            color: '#fff',
                            fontSize: 10,
                            fontWeight: 800,
                            padding: '1.5px 6px',
                            borderRadius: 10,
                          }}
                        >
                          {unreadCount} new
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      {/* Mute toggle */}
                      <button
                        onClick={() => setIsMuted(!isMuted)}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          cursor: 'pointer',
                          padding: 4,
                          borderRadius: 6,
                          color: '#94a3b8',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                        onMouseEnter={e => (e.currentTarget.style.background = '#f1f5f9')}
                        onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                        title={isMuted ? 'Unmute notification sound' : 'Mute notification sound'}
                      >
                        {isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                      </button>

                      {/* Mark all read */}
                      {unreadCount > 0 && (
                        <button
                          onClick={() => {
                            markAllAsRead();
                            setIsNotificationsOpen(false);
                          }}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            cursor: 'pointer',
                            padding: '4px 8px',
                            borderRadius: 6,
                            color: '#3b82f6',
                            fontSize: 11,
                            fontWeight: 700,
                          }}
                          onMouseEnter={e => (e.currentTarget.style.background = '#eff6ff')}
                          onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Body List */}
                  <div
                    style={{
                      maxHeight: 320,
                      overflowY: 'auto',
                      padding: '4px 0',
                    }}
                    className="custom-scrollbar"
                  >
                    {notifications.length === 0 ? (
                      <div
                        style={{
                          padding: '36px 20px',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: '#94a3b8',
                          textAlign: 'center',
                        }}
                      >
                        <div
                          style={{
                            width: 44,
                            height: 44,
                            borderRadius: '50%',
                            background: '#f8fafc',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginBottom: 10,
                            border: '1px dashed #cbd5e1',
                          }}
                        >
                          <Bell size={18} className="text-slate-400" />
                        </div>
                        <p style={{ fontSize: 13.5, fontWeight: 700, color: '#1e293b', margin: '0 0 2px' }}>All caught up!</p>
                        <p style={{ fontSize: 11.5, color: '#64748b', margin: 0 }}>You have no new notifications.</p>
                      </div>
                    ) : (
                      notifications.map(item => {
                        // Icon selection
                        let IconComponent = Bell;
                        let iconColor = '#94a3b8';
                        let iconBg = '#f1f5f9';

                        if (item.type === 'email') {
                          IconComponent = Mail;
                          iconColor = '#3b82f6';
                          iconBg = '#eff6ff';
                        } else if (item.type === 'call') {
                          IconComponent = Phone;
                          iconColor = '#f97316';
                          iconBg = '#fff7ed';
                        } else if (item.type === 'sms' || item.type === 'team_message') {
                          IconComponent = MessageSquare;
                          iconColor = '#10b981';
                          iconBg = '#ecfdf5';
                        } else if (item.type === 'deal') {
                          IconComponent = Briefcase;
                          iconColor = '#8b5cf6';
                          iconBg = '#f5f3ff';
                        } else if (item.type === 'meeting') {
                          IconComponent = Calendar;
                          iconColor = '#6366f1';
                          iconBg = '#eef2ff';
                        } else if (item.type === 'escalation') {
                          IconComponent = AlertTriangle;
                          iconColor = '#ef4444';
                          iconBg = '#fef2f2';
                        } else if (item.type === 'team_handover') {
                          IconComponent = UsersRound;
                          iconColor = '#4f46e5';
                          iconBg = '#eef2ff';
                        }

                        const isUnread = item.status === 'unread' && !sessionReadIds.has(item.id);

                        return (
                          <div
                            key={item.id}
                            style={{
                              padding: '10px 16px',
                              display: 'flex',
                              gap: 12,
                              alignItems: 'flex-start',
                              background: isUnread ? 'rgba(59,130,246,0.03)' : 'transparent',
                              borderBottom: '1px solid #f8fafc',
                              cursor: 'pointer',
                              transition: 'background 0.1s',
                            }}
                            onMouseEnter={e => {
                              e.currentTarget.style.background = isUnread ? 'rgba(59,130,246,0.06)' : '#f9fafb';
                            }}
                            onMouseLeave={e => {
                              e.currentTarget.style.background = isUnread ? 'rgba(59,130,246,0.03)' : 'transparent';
                            }}
                            onClick={() => {
                              if (isUnread) {
                                markAsRead(item.id); // fire and forget to unblock UI
                              }
                              if (item.actionUrl) {
                                navigate(item.actionUrl);
                              }
                              setIsNotificationsOpen(false);
                            }}
                          >
                            {/* Left Icon */}
                            <div
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: 10,
                                background: iconBg,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                                marginTop: 2,
                              }}
                            >
                              <IconComponent size={14} style={{ color: iconColor }} />
                            </div>

                            {/* Content */}
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <p
                                style={{
                                  fontSize: 12.5,
                                  fontWeight: isUnread ? 700 : 600,
                                  color: isUnread ? '#0f172a' : '#475569',
                                  lineHeight: 1.3,
                                  margin: '0 0 2px',
                                }}
                              >
                                {item.title}
                              </p>
                              <p
                                style={{
                                  fontSize: 11.5,
                                  color: '#64748b',
                                  lineHeight: 1.3,
                                  margin: '0 0 4px',
                                }}
                                className="truncate"
                              >
                                {item.body}
                              </p>
                              <span style={{ fontSize: 10.5, color: '#94a3b8' }}>
                                {formatTimeAgo(item.timestamp)}
                              </span>
                            </div>

                            {/* Actions (right-side) */}
                            {isUnread && (
                              <div
                                style={{
                                  width: 6,
                                  height: 6,
                                  borderRadius: '50%',
                                  background: '#3b82f6',
                                  marginTop: 15,
                                  flexShrink: 0,
                                }}
                              />
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Footer */}
                  {notifications.length > 0 && (
                    <div
                      style={{
                        padding: '8px 12px',
                        borderTop: '1px solid #f1f5f9',
                        display: 'flex',
                        justifyContent: 'center',
                        background: '#fafafa',
                      }}
                    >
                      <button
                        onClick={() => clearAll()}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          cursor: 'pointer',
                          color: '#dc2626',
                          fontSize: 11.5,
                          fontWeight: 700,
                          padding: '4px 12px',
                          borderRadius: 6,
                        }}
                        onMouseEnter={e => (e.currentTarget.style.background = '#fef2f2')}
                        onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                      >
                        Clear All
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* ── User Avatar Dropdown ── */}
          <div className="relative" style={{ marginLeft: 2 }}>
            <button
              onClick={() => setIsUserOpen(v => !v)}
              className="flex items-center rounded-xl transition-all duration-150"
              style={{
                gap: 8, padding: '5px 10px 5px 6px',
                background: isUserOpen ? '#f1f5f9' : 'transparent',
                border: '1px solid transparent',
                cursor: 'pointer',
              }}
              onMouseEnter={e => { e.currentTarget.style.background = '#f1f5f9'; e.currentTarget.style.border = '1px solid rgba(0,0,0,0.06)'; }}
              onMouseLeave={e => {
                if (!isUserOpen) {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.border = '1px solid transparent';
                }
              }}
            >
              {/* Avatar */}
              <div
                style={{
                  width: 32, height: 32, borderRadius: 10,
                  background: avatarGradient,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 12, fontWeight: 800, color: '#fff',
                  flexShrink: 0,
                  boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
                }}
              >
                {initials}
              </div>
              <div className="hidden md:block text-left" style={{ overflow: 'hidden' }}>
                <p style={{ fontSize: 12.5, fontWeight: 700, color: '#1e293b', lineHeight: 1.2 }} className="truncate">
                  {user?.displayName || user?.email?.split('@')[0] || 'Account'}
                </p>
                <p style={{ fontSize: 10.5, color: '#94a3b8', lineHeight: 1.2 }} className="truncate" title={user?.email ?? ''}>
                  {user?.email}
                </p>
              </div>
              <ChevronDown
                size={13}
                style={{
                  color: '#94a3b8',
                  transition: 'transform 0.2s ease',
                  transform: isUserOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                }}
              />
            </button>

            {isUserOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setIsUserOpen(false)} />
                <div
                  className="absolute z-50 fade-up"
                  style={{
                    top: 'calc(100% + 8px)', right: 0, width: 220,
                    background: '#fff',
                    border: '1px solid rgba(0,0,0,0.08)',
                    borderRadius: 16,
                    boxShadow: '0 8px 32px rgba(0,0,0,0.12), 0 2px 8px rgba(0,0,0,0.06)',
                    overflow: 'hidden',
                  }}
                >
                  {/* Header */}
                  <div style={{ padding: '14px 16px 10px', borderBottom: '1px solid #f1f5f9' }}>
                    <div
                      style={{
                        width: 36, height: 36, borderRadius: 12,
                        background: avatarGradient,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 13, fontWeight: 800, color: '#fff',
                        marginBottom: 8,
                        boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
                      }}
                    >
                      {initials}
                    </div>
                    <p style={{ fontSize: 13.5, fontWeight: 700, color: '#0f172a', lineHeight: 1.2 }} className="truncate">
                      {user?.displayName || user?.email}
                    </p>
                    <p style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }} className="truncate">
                      {user?.email}
                    </p>
                  </div>

                  {/* Menu items */}
                  <div style={{ padding: '6px' }}>
                    <button
                      onClick={() => { setIsUserOpen(false); navigate('/profile'); }}
                      className="w-full flex items-center rounded-xl transition-all duration-150"
                      style={{
                        gap: 10, padding: '8px 12px',
                        fontSize: 13, fontWeight: 600, color: '#374151',
                        background: 'transparent', border: 'none', cursor: 'pointer',
                      }}
                      onMouseEnter={e => (e.currentTarget.style.background = '#f9fafb')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <User size={14} style={{ color: '#94a3b8' }} />
                      Profile Settings
                    </button>
                    <button
                      onClick={() => { setIsUserOpen(false); navigate('/help'); }}
                      className="w-full flex items-center rounded-xl transition-all duration-150"
                      style={{
                        gap: 10, padding: '8px 12px',
                        fontSize: 13, fontWeight: 600, color: '#374151',
                        background: 'transparent', border: 'none', cursor: 'pointer',
                      }}
                      onMouseEnter={e => (e.currentTarget.style.background = '#f9fafb')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <Command size={14} style={{ color: '#94a3b8' }} />
                      Help & Support
                    </button>
                  </div>

                  <div style={{ borderTop: '1px solid #f1f5f9', padding: '6px' }}>
                    <button
                      onClick={handleLogout}
                      disabled={isLoggingOut}
                      className="w-full flex items-center rounded-xl transition-all duration-150 disabled:opacity-50"
                      style={{
                        gap: 10, padding: '8px 12px',
                        fontSize: 13, fontWeight: 700, color: '#dc2626',
                        background: 'transparent', border: 'none', cursor: isLoggingOut ? 'not-allowed' : 'pointer',
                      }}
                      onMouseEnter={e => (e.currentTarget.style.background = '#fef2f2')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <LogOut size={14} className={isLoggingOut ? 'animate-spin' : ''} />
                      {isLoggingOut ? 'Signing Out...' : 'Sign Out'}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

    </>
  );
}
