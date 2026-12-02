import { NavLink } from 'react-router-dom';
import {
  Activity,
  Briefcase,
  Calculator,
  DollarSign,
  Grid,
  Home,
  Mail,
  Menu,
  Phone,
  PhoneCall,
  PhoneOutgoing,
  Search,
  Settings,
  Users,
  X,
  Zap,
  FileCheck,
  Handshake,
  ListTodo,
  ArrowRightLeft,
  StickyNote
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useRole } from '../contexts/RoleContext';
import { useAuth } from '../contexts/AuthContext';

// Grouped exactly like the desktop sidebar (same objects, same role gates) —
// only the order and labels are new. NAV_ITEMS stays as the flat view of the
// same data for the bottom quick bar.
type MNavEntry = { name: string; icon: any; path: string; roles: string[] };
const M_ALL = ['admin', 'it_admin', 'team_lead', 'sales_rep', 'support_agent', 'viewer'];

const NAV_GROUPS: { label: string | null; items: MNavEntry[] }[] = [
  {
    label: null,
    items: [
      { name: 'Home', icon: Home, path: '/', roles: M_ALL },
      { name: 'Quotes', icon: Calculator, path: '/quotes', roles: M_ALL },
    ],
  },
  {
    label: 'CRM',
    items: [
      { name: 'Contacts', icon: Users, path: '/contacts', roles: M_ALL },
      { name: 'Deals', icon: Handshake, path: '/deals', roles: ['admin', 'sales_rep', 'support_agent'] },
      { name: 'Follow-ups', icon: ListTodo, path: '/tasks', roles: M_ALL },
      { name: 'Team Handover', icon: ArrowRightLeft, path: '/team-handover', roles: M_ALL },
      { name: 'Quick Notes', icon: StickyNote, path: '/quick-notes', roles: M_ALL },
      { name: 'Cold Calling', icon: PhoneOutgoing, path: '/cold-calling', roles: ['admin', 'it_admin', 'team_lead', 'sales_rep', 'support_agent'] },
      { name: 'Call History', icon: PhoneCall, path: '/call-history', roles: M_ALL },
    ],
  },
  {
    label: 'Communicate',
    items: [
      // WhatsApp tab disabled for now (2026-10-20) — re-enable by uncommenting this line and the MessageSquare import.
      // { name: 'WhatsApp', icon: MessageSquare, path: '/whatsapp', roles: M_ALL },
      { name: 'Mailbox', icon: Mail, path: '/mailbox', roles: M_ALL },
    ],
  },
  {
    label: 'Operations',
    items: [
      { name: 'All Jobs', icon: Briefcase, path: '/jobs', roles: M_ALL },
      { name: 'Saved Quotes', icon: FileCheck, path: '/saved-quotes', roles: M_ALL },
    ],
  },
  {
    label: 'Money',
    items: [
      { name: 'Profit Center', icon: DollarSign, path: '/profit', roles: M_ALL },
      { name: 'Margin Calculator', icon: Calculator, path: '/margin-calculator', roles: ['admin', 'it_admin', 'team_lead', 'sales_rep', 'support_agent'] },
      { name: 'Apps & Integrations', icon: Grid, path: '/integrations', roles: M_ALL },
    ],
  },
  {
    label: 'System',
    items: [
      { name: 'Activity Monitor', icon: Activity, path: '/activity', roles: ['admin'] },
      { name: 'Settings', icon: Settings, path: '/settings', roles: M_ALL },
    ],
  },
];

const NAV_ITEMS: MNavEntry[] = NAV_GROUPS.flatMap(g => g.items);


export function MobileHeader() {
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  const { role } = useRole();

  const groups = useMemo(
    () => NAV_GROUPS
      .map(g => ({ label: g.label, items: g.items.filter((item) => role && item.roles.includes(role)) }))
      .filter(g => g.items.length > 0),
    [role]
  );

  const initials = user?.displayName
    ? user.displayName.split(' ').map((part) => part[0]).join('').toUpperCase().slice(0, 2)
    : (user?.email || 'U').slice(0, 2).toUpperCase();

  return (
    <>
      <header className="md:hidden sticky top-0 z-[80] h-14 px-3 flex items-center justify-between border-b border-slate-200/50 bg-white/70 backdrop-blur-2xl saturate-150 shadow-sm">
        <div className="flex items-center gap-2 min-w-0">
          <img src="/logo.png" alt="UweGrow Logo" className="w-9 h-9 object-contain rounded-xl shadow-md shadow-orange-500/10 flex-shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-black text-slate-950 leading-tight truncate">UweGrow</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <NavLink
            to="/contacts"
            className="w-10 h-10 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center text-slate-600 active:scale-95"
            aria-label="Search contacts"
          >
            <Search size={17} />
          </NavLink>
          <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center text-xs font-black">
            {initials}
          </div>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="w-10 h-10 rounded-xl bg-slate-950 text-white flex items-center justify-center active:scale-95"
            aria-label="Open mobile menu"
          >
            <Menu size={19} />
          </button>
        </div>
      </header>

      {open && (
        <div className="md:hidden fixed inset-0 z-[120]">
          <button
            aria-label="Close mobile menu"
            className="absolute inset-0 bg-slate-950/55 backdrop-blur-sm"
            onClick={() => setOpen(false)}
          />
          <aside className="absolute right-0 top-0 h-full w-[84vw] max-w-sm bg-white shadow-2xl flex flex-col">
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-100">
              <div>
                <p className="text-base font-black text-slate-950">Navigation</p>
                <p className="text-xs font-semibold text-slate-400 truncate max-w-[220px]">{user?.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-10 h-10 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center"
                aria-label="Close menu"
              >
                <X size={18} />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 custom-scrollbar">
              {groups.map((group) => (
                <div key={group.label || 'home'} className="mb-1">
                  {group.label && (
                    <p className="px-4 pt-3 pb-1 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">
                      {group.label}
                    </p>
                  )}
                  <div className="space-y-1">
                    {group.items.map(({ name, icon: Icon, path }) => (
                      <NavLink
                        key={path}
                        to={path}
                        end={path === '/'}
                        onClick={() => setOpen(false)}
                        className={({ isActive }) =>
                          `flex items-center gap-3 px-4 py-3 rounded-2xl text-sm font-black transition-all ${
                            isActive
                              ? 'bg-orange-50 text-orange-600 border border-orange-100'
                              : 'text-slate-700 hover:bg-slate-50 border border-transparent'
                          }`
                        }
                      >
                        <Icon size={18} />
                        {name}
                      </NavLink>
                    ))}
                  </div>
                </div>
              ))}
            </nav>
          </aside>
        </div>
      )}
    </>
  );
}

export function MobileBottomNav() {
  const { role } = useRole();
  const BOTTOM_PATHS = ['/', '/quotes', '/cold-calling', '/call-history', '/contacts'];

  const quickItems = useMemo(
    () => NAV_ITEMS
      .filter((item) => role && item.roles.includes(role))
      .filter((item) => BOTTOM_PATHS.includes(item.path))
      .sort((a, b) => BOTTOM_PATHS.indexOf(a.path) - BOTTOM_PATHS.indexOf(b.path))
      .map((item) => ({
        ...item,
        shortName:
          item.path === '/cold-calling' ? 'Cold Call' :
          item.path === '/call-history' ? 'History' :
          item.name
      })),
    [role]
  );

  return (
    <nav className="md:hidden fixed bottom-0 left-0 right-0 z-[90] border-t border-slate-200/80 bg-white/95 backdrop-blur-xl px-1.5 pt-1.5 pb-[calc(0.4rem+env(safe-area-inset-bottom))] shadow-[0_-8px_30px_rgba(15,23,42,0.08)]">
      <div className="grid gap-0.5" style={{ gridTemplateColumns: `repeat(${quickItems.length}, minmax(0, 1fr))` }}>
        {quickItems.map(({ shortName, icon: Icon, path }) => (
          <NavLink
            key={path}
            to={path}
            end={path === '/'}
            className={({ isActive }) =>
              `h-12 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9.5px] font-black transition-all ${
                isActive
                  ? 'bg-orange-50 text-orange-600 shadow-sm shadow-orange-500/10'
                  : 'text-slate-500 hover:text-slate-700 active:bg-slate-100'
              }`
            }
          >
            <Icon size={17} className="shrink-0" />
            <span className="leading-tight text-center truncate max-w-full px-0.5">{shortName}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

