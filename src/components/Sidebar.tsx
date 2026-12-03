import { useState, useEffect } from 'react';
import {
  Home, Users, Building2, Briefcase, Zap, Settings, Grid, Phone, PhoneCall, PhoneOutgoing,
  Shield, AlertTriangle, UsersRound, UserPlus, Mail,
  Activity, Calculator, DollarSign, Video, ChevronLeft, ChevronRight, MessageSquareText, FileCheck, Navigation, Handshake, ListTodo, ArrowRightLeft, StickyNote, ClipboardList
} from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useRole } from '../contexts/RoleContext';
import { useAuth } from '../contexts/AuthContext';
import { loadFollowUpDueCount } from '../services/employeeTasks';

// ── Navigation groups ────────────────────────────────────────────────────────
// Organised by job, not by feature: one labelled home per thing. Every item,
// path and role gate below is identical to the old flat list — only the
// grouping and order changed. New items join the group of the OBJECT they
// belong to; actions/filters/streams never become top-level items.
type NavEntry = { name: string; icon: any; path: string; roles: string[] };

const ALL_ROLES = ['admin', 'it_admin', 'team_lead', 'sales_rep', 'support_agent', 'viewer'];

const GROUPS: { label: string | null; items: NavEntry[] }[] = [
  {
    label: null,
    items: [
      { name: 'Dashboard', icon: Home, path: '/', roles: ALL_ROLES },
      { name: 'Live Quoting', icon: Calculator, path: '/quotes', roles: ALL_ROLES },
    ],
  },
  {
    label: 'CRM',
    items: [
      { name: 'Contacts',    icon: Users,         path: '/contacts',     roles: ALL_ROLES },
      { name: 'Companies',   icon: Building2,     path: '/companies',    roles: ALL_ROLES },
      { name: 'Deals',       icon: Handshake,     path: '/deals',        roles: ['admin', 'sales_rep', 'support_agent'] },
      { name: 'Follow-ups',  icon: ListTodo,      path: '/tasks',        roles: ALL_ROLES },
      { name: 'My Tasks', icon: ClipboardList, path: '/my-tasks', roles: ALL_ROLES },
      { name: 'Team Handover', icon: ArrowRightLeft, path: '/team-handover', roles: ALL_ROLES },
      { name: 'Quick Notes', icon: StickyNote, path: '/quick-notes', roles: ALL_ROLES },
      { name: 'Cold Calling', icon: PhoneOutgoing, path: '/cold-calling', roles: ['admin', 'it_admin', 'team_lead', 'sales_rep', 'support_agent'] },
      { name: 'Call History', icon: PhoneCall,     path: '/call-history', roles: ALL_ROLES },
      { name: 'WorkSheet', icon: PhoneCall,     path: '/workSheet', roles: ALL_ROLES },
    ],
  },
  {
    label: 'Communicate',
    items: [
      { name: 'Messages', icon: MessageSquareText, path: '/messages',  roles: ALL_ROLES },
      // WhatsApp tab disabled for now (2026-10-20) — re-enable by uncommenting this line and the MessageSquare import.
      // { name: 'WhatsApp', icon: MessageSquare,     path: '/whatsapp',  roles: ALL_ROLES },
      { name: 'Teams',    icon: Video,             path: '/teams',     roles: ALL_ROLES },
      { name: 'Mailbox',  icon: Mail,              path: '/mailbox',   roles: ALL_ROLES },
    ],
  },
  {
    label: 'Operations',
    items: [
      { name: 'Saved Quotes', icon: FileCheck,  path: '/saved-quotes', roles: ALL_ROLES },
      { name: 'All Jobs',     icon: Briefcase,  path: '/jobs',         roles: ALL_ROLES },
      { name: 'Job Tracking', icon: Navigation, path: '/tracking',     roles: ALL_ROLES },
    ],
  },
  {
    label: 'Money',
    items: [
      { name: 'Profit Center', icon: DollarSign, path: '/profit',       roles: ALL_ROLES },
      { name: 'Margin Calculator', icon: Calculator, path: '/margin-calculator', roles: ['admin', 'it_admin', 'team_lead', 'sales_rep', 'support_agent'] },
      { name: 'Marketplace',   icon: Grid,       path: '/integrations', roles: ALL_ROLES },
    ],
  },
];

const ADMIN = [
  { name: 'Customer Management', icon: Users, path: '/customers' },
  { name: 'Customer Quotes', icon: FileCheck, path: '/customer-quote-requests' },
  { name: 'Customer Margins', icon: Calculator, path: '/customer-margins' },
  { name: 'Carrier & Service Master', icon: Building2, path: '/carrier-service-master' },
  { name: 'Employee Tasks', icon: ClipboardList, path: '/employee-tasks' },
  { name: 'Escalations',      icon: AlertTriangle, path: '/escalations' },
  { name: 'Activity Monitor', icon: Activity,      path: '/activity' },
  { name: 'Remote Hiring',    icon: UserPlus,      path: '/recruitment' },
  { name: 'Team Portal',      icon: UsersRound,    path: '/team' },
];

// Psychologically proven color palette for roles
const ROLE_ACCENT: Record<string, string> = {
  admin:         '#fb923c',   // warm orange — leadership
  it_admin:      '#f43f5e',   // rose — technical authority
  team_lead:     '#a78bfa',   // soft purple — authority
  sales_rep:     '#60a5fa',   // sky blue — energy
  support_agent: '#34d399',   // emerald — helpfulness
};

export default function Sidebar() {
  const { role } = useRole();
  const { user } = useAuth();

  // Count follow-ups through the authenticated API so employee-task privacy
  // rules do not require broad client reads from the shared tasks collection.
  const [followUpDue, setFollowUpDue] = useState(0);
  useEffect(() => {
    if (!user?.uid) return;
    let active = true;
    const refreshCount = () => {
      loadFollowUpDueCount()
        .then((count) => { if (active) setFollowUpDue(count); })
        .catch((error) => console.error('[Sidebar] Failed to load follow-up count:', error));
    };
    refreshCount();
    const interval = window.setInterval(refreshCount, 60_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [user?.uid]);
  
  // Collapse state loaded from localStorage for session persistence
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('crm_sidebar_collapsed') === 'true');

  // Hovered item state for premium custom tooltips
  const [hoveredItem, setHoveredItem] = useState<{ label: string; top: number; left: number } | null>(null);

  const toggleCollapse = () => {
    const nextState = !collapsed;
    setCollapsed(nextState);
    localStorage.setItem('crm_sidebar_collapsed', String(nextState));
  };

  const groups = GROUPS
    .map(g => ({
      label: g.label,
      items: g.items
        .filter(i => role && i.roles.includes(role))
        .map(item => (item.path === '/jobs' && role !== 'admin' && role !== 'it_admin')
          ? { ...item, name: 'My Jobs' }
          : item),
    }))
    .filter(g => g.items.length > 0);
  const adminItems = role === 'admin'
    ? ADMIN
    : role === 'it_admin'
      ? ADMIN.filter((item) => item.path !== '/employee-tasks')
      : [];

  const accent = ROLE_ACCENT[role || ''] || '#60a5fa';
  const initials = user?.displayName
    ? user.displayName.split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2)
    : (user?.email || 'U').slice(0, 2).toUpperCase();

  /* ── Styles ─────────────────────────────── */
  const itemBase: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: collapsed ? 'center' : 'flex-start',
    padding: collapsed ? '0' : '9px 12px',
    borderRadius: collapsed ? 12 : 10,
    marginBottom: 4,
    fontSize: 13.5,
    fontWeight: 500,
    textDecoration: 'none',
    letterSpacing: '-0.01em',
    transition: 'background 0.15s ease, color 0.15s ease, width 0.2s cubic-bezier(0.4, 0, 0.2, 1), margin 0.2s cubic-bezier(0.4, 0, 0.2, 1), border-radius 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
    willChange: 'width, margin',
    /* Explicit bright text so it's always readable on dark bg */
    color: '#a8bfd8',
    background: 'transparent',
    borderTop: 'none',
    borderRight: 'none',
    borderBottom: 'none',
    borderLeft: 'none',
    cursor: 'pointer',
    width: collapsed ? '40px' : '100%',
    height: '40px',
    margin: collapsed ? '4px auto' : '2px 0',
    boxSizing: 'border-box',
  };

  const itemActive: React.CSSProperties = {
    ...itemBase,
    color: '#ffffff',
    fontWeight: 700,
    background: 'rgba(99,130,255,0.14)',
    borderLeft: collapsed ? 'none' : '3px solid #6382ff',
    boxShadow: collapsed ? '0 0 12px rgba(99,130,255,0.2)' : 'none',
  };

  const itemHoverStyle: React.CSSProperties = {
    color: '#e2ecff',
    background: 'rgba(168,191,216,0.07)',
  };

  function NavItem({ to, icon: Icon, label, accentColor, end, badge }: {
    to: string; icon: any; label: string; accentColor?: string; end?: boolean; badge?: number;
  }) {
    return (
      <NavLink
        to={to}
        end={end}
        style={({ isActive }) => isActive ? itemActive : itemBase}
        onMouseEnter={e => {
          const el = e.currentTarget;
          if (!el.getAttribute('aria-current')) {
            el.style.color = itemHoverStyle.color as string;
            el.style.background = itemHoverStyle.background as string;
          }
          if (collapsed) {
            const rect = el.getBoundingClientRect();
            setHoveredItem({
              label,
              top: rect.top + rect.height / 2,
              left: rect.right + 8
            });
          }
        }}
        onMouseLeave={e => {
          const el = e.currentTarget;
          if (!el.getAttribute('aria-current')) {
            el.style.color = '#a8bfd8';
            el.style.background = 'transparent';
          }
          setHoveredItem(null);
        }}
      >
        {({ isActive }) => (
          <>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 20,
              flexShrink: 0,
            }}>
              <Icon
                size={18}
                style={{
                  color: isActive ? (accentColor || '#6382ff') : 'currentColor',
                  flexShrink: 0,
                  transition: 'color 0.15s',
                }}
              />
            </div>
            <span style={{
              flex: 1,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              opacity: collapsed ? 0 : 1,
              maxWidth: collapsed ? 0 : 180,
              marginLeft: collapsed ? 0 : 12,
              transition: 'opacity 0.15s ease, max-width 0.2s cubic-bezier(0.4, 0, 0.2, 1), margin 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
            }}>
              {label}
            </span>
            {!!badge && !collapsed && (
              <span style={{
                minWidth: 21,
                height: 20,
                padding: '0 7px',
                borderRadius: 999,
                background: '#f97316',
                color: '#ffffff',
                fontSize: 10.5,
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                marginLeft: 4,
              }}>
                {badge}
              </span>
            )}
            {isActive && !collapsed && (
              <span style={{
                width: 5, height: 5, borderRadius: '50%',
                background: accentColor || '#6382ff',
                flexShrink: 0,
                marginLeft: 4,
              }} />
            )}
          </>
        )}
      </NavLink>
    );
  }

  return (
    <aside
      className="hidden md:flex flex-col h-screen flex-shrink-0"
      style={{
        width: collapsed ? 68 : 228,
        background: 'var(--sb-bg, #071228)',       /* solid deep midnight navy for contrast */
        borderRight: '1px solid var(--sb-border)',
        position: 'relative',
        zIndex: 60, // Ensure sidebar sits above TopBar (zIndex: 50) and main layout content
        overflow: 'visible', // Visible to allow floating collapse button & tooltips
        transition: 'width 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
        willChange: 'width', // Hardware acceleration hint
      }}
    >
      {/* ── Ambient glow container (clipped to border) ── */}
      <div style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        borderRadius: 'inherit',
        zIndex: 0,
      }}>
        <div style={{
          position: 'absolute', top: -50, left: -60, width: 260, height: 220,
          background: 'radial-gradient(ellipse, rgba(99,130,255,0.14) 0%, transparent 65%)',
          borderRadius: '50%',
        }} />
        <div style={{
          position: 'absolute', bottom: 60, right: -80, width: 220, height: 180,
          background: 'radial-gradient(ellipse, rgba(167,139,250,0.08) 0%, transparent 65%)',
          borderRadius: '50%',
        }} />
      </div>

      {/* ── Logo Header ── */}
      <div style={{
        padding: '18px 16px 15px',
        borderBottom: '1px solid rgba(99,130,255,0.08)',
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'flex-start',
        flexShrink: 0, 
        position: 'relative', 
        zIndex: 1,
        height: 70, // Fixed height to prevent vertical layout shifting
        boxSizing: 'border-box',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
          <img 
            src="/logo.png" 
            alt="UweGrow Logo" 
            style={{
              width: 34, 
              height: 34, 
              borderRadius: 8, 
              flexShrink: 0,
              objectFit: 'contain',
              marginLeft: collapsed ? 1 : 0,
              transition: 'margin 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
            }} 
          />
          <div style={{
            opacity: collapsed ? 0 : 1,
            maxWidth: collapsed ? 0 : 150,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            transition: 'opacity 0.15s ease, max-width 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
          }}>
            <p style={{ margin:0, fontSize: 14, fontWeight: 800, color: '#ffffff', letterSpacing: '-0.02em', lineHeight: 1.2 }}>
              UweGrow
            </p>
            <p style={{ margin:0, fontSize: 9.5, fontWeight: 700, color: '#f97316', letterSpacing: '0.12em', textTransform: 'uppercase', lineHeight: 1, marginTop: 1 }}>
              Freight Platform
            </p>
          </div>
        </div>
      </div>

      {/* ── Nav ── */}
      <nav
        className="flex-1 overflow-y-auto custom-scrollbar"
        style={{ padding: '12px 10px', position: 'relative', zIndex: 1, overflowX: 'hidden' }}
        onScroll={() => setHoveredItem(null)}
      >
        {/* Grouped navigation — one labelled home per job */}
        {groups.map((group, gi) => (
          <div key={group.label || 'home'}>
            {gi > 0 && (
              <div style={{ height: 1, background: 'rgba(99,130,255,0.08)', margin: '12px 6px 10px' }} />
            )}
            {group.label && !collapsed && (
              <p style={{
                fontSize: 9.5, fontWeight: 800, letterSpacing: '0.14em', textTransform: 'uppercase',
                color: '#7186ab',     /* readable but subtle on navy */
                padding: '0 12px 6px', margin: 0,
              }}>
                {group.label}
              </p>
            )}
            {group.items.map(item => (
              <NavItem
                key={item.name}
                to={item.path}
                icon={item.icon}
                label={item.name}
                accentColor="#6382ff"
                end={item.path === '/'}
                badge={item.path === '/tasks' ? followUpDue : undefined}
              />
            ))}
          </div>
        ))}

        {adminItems.length > 0 && (
          <>
            <div style={{ height: 1, background: 'rgba(99,130,255,0.08)', margin: '12px 6px 10px' }} />
            {!collapsed && (
              <p style={{
                fontSize: 9.5, fontWeight: 800, letterSpacing: '0.14em', textTransform: 'uppercase',
                color: '#7186ab',
                padding: '0 12px 6px', margin: 0,
              }}>
                Admin
              </p>
            )}
            {adminItems.map(item => (
              <NavItem
                key={item.name}
                to={item.path}
                icon={item.icon}
                label={item.name}
                accentColor="#a78bfa"
              />
            ))}
          </>
        )}
      </nav>

      {/* ── Footer ── */}
      <div style={{
        padding: '10px 10px 14px',
        borderTop: '1px solid rgba(99,130,255,0.08)',
        flexShrink: 0, position: 'relative', zIndex: 1,
        display: 'flex',
        flexDirection: 'column',
        alignItems: collapsed ? 'center' : 'stretch',
        transition: 'align-items 0.3s cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}>
        {/* Settings link */}
        <NavLink
          to="/settings"
          style={({ isActive }) => isActive ? itemActive : itemBase}
          onMouseEnter={e => {
            const el = e.currentTarget;
            if (!el.getAttribute('aria-current')) {
              el.style.color = '#e2ecff';
              el.style.background = 'rgba(168,191,216,0.07)';
            }
            if (collapsed) {
              const rect = el.getBoundingClientRect();
              setHoveredItem({
                label: 'Settings',
                top: rect.top + rect.height / 2,
                left: rect.right + 8
              });
            }
          }}
          onMouseLeave={e => {
            const el = e.currentTarget;
            if (!el.getAttribute('aria-current')) {
              el.style.color = '#a8bfd8';
              el.style.background = 'transparent';
            }
            setHoveredItem(null);
          }}
        >
          {({ isActive }) => (
            <>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 20,
                flexShrink: 0,
              }}>
                <Settings size={18} style={{ flexShrink: 0, color: 'currentColor' }} />
              </div>
              <span style={{
                flex: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                opacity: collapsed ? 0 : 1,
                maxWidth: collapsed ? 0 : 180,
                marginLeft: collapsed ? 0 : 12,
                transition: 'opacity 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), max-width 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), margin 0.2s cubic-bezier(0.2, 0.8, 0.2, 1)',
              }}>
                Settings
              </span>
            </>
          )}
        </NavLink>

        {/* User pill */}
        {role && (
          <div style={{
            marginTop: 8,
            padding: collapsed ? '0' : '9px 12px',
            borderRadius: collapsed ? 12 : 11,
            background: collapsed ? 'transparent' : 'rgba(99,130,255,0.07)',
            border: collapsed ? 'none' : '1px solid rgba(99,130,255,0.1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: collapsed ? 'center' : 'flex-start',
            transition: 'all 0.3s cubic-bezier(0.2, 0.8, 0.2, 1)',
            width: collapsed ? '40px' : '100%',
            height: '40px',
            cursor: collapsed ? 'pointer' : 'default',
          }}
          onMouseEnter={e => {
            if (collapsed) {
              const rect = e.currentTarget.getBoundingClientRect();
              setHoveredItem({
                label: `${user?.displayName || user?.email?.split('@')[0] || 'User'} (${role.replace(/_/g, ' ')})`,
                top: rect.top + rect.height / 2,
                left: rect.right + 8
              });
            }
          }}
          onMouseLeave={() => {
            setHoveredItem(null);
          }}
          >
            <div style={{
              width: 32, height: 32, borderRadius: 10, flexShrink: 0,
              background: `${accent}25`,
              border: `1.5px solid ${accent}50`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 11, fontWeight: 800, color: accent,
              transition: 'all 0.3s cubic-bezier(0.2, 0.8, 0.2, 1)',
              margin: collapsed ? 'auto' : '0',
            }}>
              {initials}
            </div>
            
            <div style={{
              overflow: 'hidden',
              flex: 1,
              minWidth: 0,
              opacity: collapsed ? 0 : 1,
              maxWidth: collapsed ? 0 : 180,
              marginLeft: collapsed ? 0 : 9,
              transition: 'opacity 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), max-width 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), margin 0.2s cubic-bezier(0.2, 0.8, 0.2, 1)',
            }}>
              <p style={{
                margin: 0, fontSize: 12, fontWeight: 700,
                color: '#c9d8f0',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.3,
              }}>
                {user?.displayName || user?.email?.split('@')[0] || 'User'}
              </p>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                <Shield size={8} style={{ color: accent, flexShrink: 0 }} />
                <p style={{
                  margin: 0, fontSize: 10, fontWeight: 700,
                  color: accent, textTransform: 'capitalize', letterSpacing: '0.03em',
                }}>
                  {role.replace(/_/g, ' ')}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Premium Custom Tooltip ── */}
      {collapsed && hoveredItem && (
        <div
          style={{
            position: 'fixed',
            left: hoveredItem.left,
            top: hoveredItem.top,
            transform: 'translateY(-50%)',
            padding: '6px 12px',
            borderRadius: '8px',
            background: '#0d1527', // Matching dark theme navy
            border: '1px solid rgba(99, 130, 255, 0.20)',
            color: '#ffffff',
            fontSize: '12.5px',
            fontWeight: 600,
            whiteSpace: 'nowrap',
            boxShadow: '0 4px 20px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.2)',
            pointerEvents: 'none',
            zIndex: 9999, // Ensure it is on top of everything
            animation: 'sidebarFadeIn 0.15s cubic-bezier(0.2, 0.8, 0.2, 1) forwards',
            fontFamily: 'var(--font-inter), sans-serif',
          }}
        >
          {hoveredItem.label}
          {/* Tooltip Arrow */}
          <div style={{
            position: 'absolute',
            right: '100%',
            top: '50%',
            transform: 'translateY(-50%)',
            borderWidth: '5px',
            borderStyle: 'solid',
            borderColor: 'transparent rgba(99, 130, 255, 0.20) transparent transparent',
          }} />
          <div style={{
            position: 'absolute',
            right: '100%',
            top: '50%',
            transform: 'translateY(-50%)',
            marginRight: '-1.5px',
            borderWidth: '5px',
            borderStyle: 'solid',
            borderColor: 'transparent #0d1527 transparent transparent',
          }} />
        </div>
      )}

      {/* Inline animation definitions */}
      <style>{`
        @keyframes sidebarFadeIn {
          from { opacity: 0; transform: translateY(-50%) translateX(4px); }
          to { opacity: 1; transform: translateY(-50%) translateX(0); }
        }
      `}</style>

      {/* ── Floating Expand/Collapse Button ── */}
      <button
        onClick={toggleCollapse}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        style={{
          position: 'absolute',
          top: '23px', // Aligns vertically with the Zap logo icon center
          right: '-10px',
          width: '22px',
          height: '22px',
          borderRadius: '50%',
          background: '#071228', // Exact matching sidebar bg
          border: '1px solid rgba(99, 130, 255, 0.25)',
          boxShadow: '0 2px 6px rgba(0, 0, 0, 0.35)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#a8bfd8',
          cursor: 'pointer',
          zIndex: 100, // Explicitly high z-index to avoid overlap by LogoHeader or Nav
          transition: 'background 0.15s, color 0.15s, border-color 0.15s, transform 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
          transform: collapsed ? 'rotate(180deg)' : 'rotate(0deg)',
        }}
        onMouseEnter={e => {
          e.currentTarget.style.background = '#6382ff';
          e.currentTarget.style.color = '#ffffff';
          e.currentTarget.style.borderColor = '#6382ff';
          e.currentTarget.style.transform = collapsed ? 'rotate(180deg) scale(1.15)' : 'rotate(0deg) scale(1.15)';
        }}
        onMouseLeave={e => {
          e.currentTarget.style.background = '#071228';
          e.currentTarget.style.color = '#a8bfd8';
          e.currentTarget.style.borderColor = 'rgba(99, 130, 255, 0.2)';
          e.currentTarget.style.transform = collapsed ? 'rotate(180deg)' : 'rotate(0deg)';
        }}
      >
        <ChevronLeft size={13} strokeWidth={2.5} />
      </button>
    </aside>
  );
}
