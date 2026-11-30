import { useEffect, useState } from 'react';
import {
  DollarSign, Users, Truck, Phone, Crown, AlertTriangle,
  ChevronRight, TrendingUp, ArrowUpRight, Plus,
  Activity, Zap, Target, BarChart3, MessageSquare
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { db, collection, query, where, getCountFromServer } from '../lib/firebase';
import CarrierNetworkWidget from '../components/CarrierNetworkWidget';
import TasksWidget from '../components/TasksWidget';
import LeadDatabaseWidget from '../components/LeadDatabaseWidget';
import PersonalStatsWidget from '../components/PersonalStatsWidget';
import PerformanceChartsWidget from '../components/PerformanceChartsWidget';
import ErrorBoundary from '../components/ErrorBoundary';
import AnimatedNumber from '../components/AnimatedNumber';

interface QuickStat {
  label: string;
  value: string | number;
  sub: string;
  icon: React.ReactNode;
  tint: string;
  iconColor: string;
  action: () => void;
}

export default function Dashboard() {
  const { user } = useAuth();
  const { isAdmin, teamMembers, myTeamMemberIds } = useRole();
  const navigate = useNavigate();
  const [stats, setStats] = useState<{ carriers: number; leads: number }>(() => {
    try {
      const cached = localStorage.getItem('dashboard_stats');
      if (cached) return JSON.parse(cached);
    } catch (e) {
      // Fallback to seeded defaults on cache miss or storage disabled
    }
    return { carriers: 87, leads: 1363 };
  });

  const isForam = user?.email?.toLowerCase() === 'foram@humefreight.com.au' || user?.uid === 'gy9cThP0Y3O4lENZjY45fdM2KG32';
  const isMeshwa = user?.email?.toLowerCase() === 'meshwa@humefreight.com.au' || user?.uid === 'mEshWa7yAsbVzcS7MQoe4CciHE32';
  const firstName = user?.displayName?.split(' ')[0] || user?.email?.split('@')[0] || 'there';
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const greetingEmoji = hour < 12 ? '☀️' : hour < 17 ? '⚡' : '🌙';
  const currentDate = new Date().toLocaleDateString('en-AU', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  });

  useEffect(() => {
    const fetchStats = async () => {
      const lastQuotaFailure = Number(localStorage.getItem('dashboard_stats_quota_failed_at') || 0);
      if (Date.now() - lastQuotaFailure < 5 * 60 * 1000) return;

      try {
        const visibleContactIds = Array.from(new Set([
          ...myTeamMemberIds,
          user?.uid,
          'unassigned'
        ].filter(Boolean) as string[])).slice(0, 10);
        const carrierQuery = isAdmin
          ? query(collection(db, 'contacts'), where('type', '==', 'carrier'))
          : query(collection(db, 'contacts'), where('type', '==', 'carrier'), where('userId', 'in', visibleContactIds));
        const leadQuery = isAdmin
          ? query(collection(db, 'contacts'), where('type', '==', 'lead'))
          : query(collection(db, 'contacts'), where('type', '==', 'lead'), where('userId', 'in', visibleContactIds));

        const newStats = await Promise.all([
          getCountFromServer(carrierQuery),
          getCountFromServer(leadQuery),
        ]).then(([carrierSnap, leadSnap]) => ({
          carriers: carrierSnap.data().count,
          leads: leadSnap.data().count,
        }));
        setStats(newStats);
        localStorage.setItem('dashboard_stats', JSON.stringify(newStats));
        localStorage.removeItem('dashboard_stats_quota_failed_at');
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === 'resource-exhausted') {
          localStorage.setItem('dashboard_stats_quota_failed_at', String(Date.now()));
          console.warn('[Dashboard] Firestore quota exhausted. Using cached stats for now.');
        } else {
          console.error('[Dashboard] fetchStats error:', err);
        }
      }
    };
    fetchStats();
  }, [isAdmin, myTeamMemberIds, user?.uid]);

  const quickStats: QuickStat[] = [
    ...(!isForam && !isMeshwa ? [{
      label: 'Carriers',
      value: stats.carriers,
      sub: 'In network',
      icon: <Truck size={22} />,
      tint: 'rgba(249,115,22,0.12)',
      iconColor: '#ea580c',
      action: () => navigate('/contacts?type=carrier'),
    }] : []),
    ...(isAdmin || isForam || isMeshwa ? [{
      label: 'Leads',
      value: isForam ? (stats.leads || 300) : isMeshwa ? (stats.leads || 50) : stats.leads,
      sub: (isForam || isMeshwa) ? 'Assigned leads' : 'Prospects',
      icon: <Target size={22} />,
      tint: 'rgba(37,99,235,0.12)',
      iconColor: '#2563eb',
      action: () => navigate('/contacts?type=lead'),
    }] : []),
    {
      label: 'Profit Center',
      value: 'View →',
      sub: 'Track earnings',
      icon: <TrendingUp size={22} />,
      tint: 'rgba(22,163,74,0.12)',
      iconColor: '#16a34a',
      action: () => navigate('/profit'),
    },
  ];

  return (
    <div className="min-h-screen" style={{ background: '#f5f5f7' }}>
      <div className="max-w-6xl mx-auto px-6 py-8" style={{ paddingBottom: 80 }}>

        {/* ── Hero Header ── */}
        <div className="fade-up" style={{ marginBottom: 32, position: 'relative' }}>
          {/* Ambient drifting blobs */}
          <div aria-hidden className="animate-blob" style={{ position: 'absolute', top: -50, right: '6%', width: 300, height: 300, borderRadius: '50%', background: 'radial-gradient(circle, rgba(99,130,255,0.16), transparent 70%)', filter: 'blur(50px)', pointerEvents: 'none' }} />
          <div aria-hidden className="animate-blob" style={{ position: 'absolute', top: 30, right: '30%', width: 210, height: 210, borderRadius: '50%', background: 'radial-gradient(circle, rgba(249,115,22,0.13), transparent 70%)', filter: 'blur(50px)', pointerEvents: 'none', animationDelay: '-7s' }} />
          <div className="flex items-start justify-between flex-wrap gap-4" style={{ position: 'relative', zIndex: 1 }}>
            <div>
              <p className="eyebrow" style={{ marginBottom: 8 }}>
                {currentDate}
              </p>
              <h1
                style={{
                  fontSize: 34, fontWeight: 800, color: '#1d1d1f',
                  letterSpacing: '-0.025em', lineHeight: 1.08, margin: 0,
                }}
              >
                {greeting}, {firstName} {greetingEmoji}
              </h1>
              <p style={{ fontSize: 15, color: '#6e6e73', marginTop: 8, fontWeight: 400 }}>
                {isAdmin
                  ? (stats.carriers + stats.leads > 0
                      ? <>You have <AnimatedNumber value={stats.carriers} duration={1000} style={{ fontWeight: 700, color: '#1d1d1f' }} /> carriers and <AnimatedNumber value={stats.leads} duration={1200} style={{ fontWeight: 700, color: '#1d1d1f' }} /> leads in your pipeline.</>
                      : 'Welcome to your UweGrow command center.')
                  : isForam
                    ? <>You have <AnimatedNumber value={stats.leads || 100} duration={1000} style={{ fontWeight: 700, color: '#1d1d1f' }} /> leads in your calling pipeline.</>
                    : (stats.carriers > 0
                        ? <>You have <AnimatedNumber value={stats.carriers} duration={1000} style={{ fontWeight: 700, color: '#1d1d1f' }} /> carriers in your pipeline.</>
                        : 'Welcome to your UweGrow command center.')}
              </p>
            </div>

            <div className="flex items-center" style={{ gap: 10 }}>
              {isAdmin && (
                <button
                  onClick={() => navigate('/contacts')}
                  className="flex items-center pressable"
                  style={{
                    gap: 7, padding: '10px 18px',
                    background: '#fff', color: '#1d1d1f',
                    border: '1px solid rgba(0,0,0,0.08)',
                    borderRadius: 14, fontSize: 14, fontWeight: 600,
                    boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                  }}
                  onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 4px 16px rgba(0,0,0,0.1)'; e.currentTarget.style.transform = 'translateY(-1px)'; }}
                  onMouseLeave={e => { e.currentTarget.style.boxShadow = '0 1px 4px rgba(0,0,0,0.06)'; e.currentTarget.style.transform = 'translateY(0)'; }}
                >
                  <Plus size={15} strokeWidth={2.5} />
                  Add Contact
                </button>
              )}
              {isAdmin && (
                <button
                onClick={() => navigate('/activity')}
                className="pressable"
                style={{
                  display: 'flex', alignItems: 'center', gap: 7, padding: '10px 18px',
                  background: 'linear-gradient(135deg, #6366f1, #4f46e5)',
                  color: '#fff', border: 'none', borderRadius: 14,
                  fontSize: 14, fontWeight: 600,
                  boxShadow: '0 4px 14px rgba(99,102,241,0.35)',
                  cursor: 'pointer', transition: 'all 0.2s',
                }}
                onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 4px 20px rgba(139,92,246,0.45)'; }}
                onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 2px 12px rgba(139,92,246,0.35)'; }}
              >
                  <Activity size={15} />
                  Team Activity
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ── Admin Banner ── */}
        {isAdmin && teamMembers.length > 0 && (
          <div
            className="fade-up shine-card auto-shine animate-gradient-x"
            style={{
              marginBottom: 28,
              borderRadius: 20,
              padding: '20px 24px',
              background: 'linear-gradient(135deg, #1e3a8a 0%, #1d4ed8 45%, #4f46e5 70%, #7c3aed 100%)',
              boxShadow: '0 8px 32px rgba(30,58,138,0.30), 0 2px 8px rgba(0,0,0,0.12)',
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              flexWrap: 'wrap', gap: 16,
              position: 'relative', overflow: 'hidden',
              animationDelay: '0.05s',
            }}
          >
            {/* Decorative circles */}
            <div style={{
              position: 'absolute', top: -30, right: 120,
              width: 120, height: 120, borderRadius: '50%',
              background: 'rgba(255,255,255,0.07)', pointerEvents: 'none',
            }} />
            <div style={{
              position: 'absolute', bottom: -40, right: -10,
              width: 160, height: 160, borderRadius: '50%',
              background: 'rgba(255,255,255,0.05)', pointerEvents: 'none',
            }} />

            <div className="flex items-center" style={{ gap: 16, position: 'relative' }}>
              <div style={{
                width: 44, height: 44, borderRadius: 14,
                background: 'rgba(255,255,255,0.18)',
                backdropFilter: 'blur(8px)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <Crown size={20} className="text-white" />
              </div>
              <div>
                <p style={{ fontWeight: 800, color: '#fff', fontSize: 15, lineHeight: 1.2 }}>Admin Control Center</p>
                <p style={{ color: 'rgba(255,255,255,0.75)', fontSize: 12.5, marginTop: 3 }}>
                  <span style={{ background: 'rgba(255,255,255,0.2)', borderRadius: 6, padding: '1px 7px', marginRight: 6 }}>
                    {teamMembers.filter(m => m.status === 'active').length} active
                  </span>
                  {teamMembers.filter(m => m.role === 'sales_rep').length} sales ·{' '}
                  {teamMembers.filter(m => m.role === 'support_agent').length} support
                </p>
              </div>
            </div>

            <div className="flex items-center" style={{ gap: 8, position: 'relative' }}>
              <button
                onClick={() => navigate('/escalations')}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '8px 14px', borderRadius: 10,
                  background: 'rgba(255,255,255,0.15)',
                  backdropFilter: 'blur(8px)',
                  color: '#fff', fontWeight: 700, fontSize: 12.5,
                  border: '1px solid rgba(255,255,255,0.20)',
                  cursor: 'pointer', transition: 'background 0.2s',
                }}
                onMouseEnter={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.25)')}
                onMouseLeave={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.15)')}
              >
                <AlertTriangle size={13} /> Escalations
              </button>
              <button
                onClick={() => navigate('/activity')}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '8px 14px', borderRadius: 10,
                  background: 'rgba(255,255,255,0.15)',
                  backdropFilter: 'blur(8px)',
                  color: '#fff', fontWeight: 700, fontSize: 12.5,
                  border: '1px solid rgba(255,255,255,0.20)',
                  cursor: 'pointer', transition: 'background 0.2s',
                }}
                onMouseEnter={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.25)')}
                onMouseLeave={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.15)')}
              >
                <BarChart3 size={13} /> Activity
              </button>
              <button
                onClick={() => navigate('/team')}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '8px 16px', borderRadius: 10,
                  background: '#fff',
                  color: '#1e3a8a', fontWeight: 800, fontSize: 12.5,
                  border: 'none', cursor: 'pointer',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
                  transition: 'all 0.2s',
                }}
                onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 4px 16px rgba(0,0,0,0.15)'; }}
                onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.1)'; }}
              >
                Team Portal <ChevronRight size={13} />
              </button>
            </div>
          </div>
        )}

        {/* ── Quick Stats ── */}
        <p className="eyebrow fade-up" style={{ marginBottom: 12, paddingLeft: 4, animationDelay: '0.06s' }}>Overview</p>
        <div
          className="fade-up grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8"
          style={{ animationDelay: '0.08s' }}
        >
          {quickStats.map((s, i) => (
            <button
              key={s.label}
              onClick={s.action}
              className="apple-card apple-card-hover pressable text-left group shine-card"
              style={{
                padding: '22px', cursor: 'pointer',
                animationDelay: `${i * 0.04}s`,
              }}
            >
              {/* Icon */}
              <div
                style={{
                  width: 52, height: 52, borderRadius: 16,
                  background: s.tint,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: s.iconColor, marginBottom: 18,
                  transition: 'transform 0.3s var(--spring-easing)',
                }}
                className="group-hover:scale-110 icon-nudge"
              >
                {s.icon}
              </div>

              <p
                className="stat-num"
                style={{ fontSize: 32, fontWeight: 800, color: '#1d1d1f', lineHeight: 1, letterSpacing: '-0.03em' }}
              >
                {typeof s.value === 'number'
                  ? <AnimatedNumber value={s.value} duration={1100} />
                  : s.value}
              </p>
              <p style={{ fontSize: 15, fontWeight: 600, color: '#1d1d1f', marginTop: 6 }}>{s.label}</p>
              <p style={{ fontSize: 13, color: '#86868b', marginTop: 2 }}>{s.sub}</p>
            </button>
          ))}
        </div>

        {/* ── Follow-ups ── */}
        <div className="fade-up mb-8" style={{ animationDelay: '0.08s' }}>
          <ErrorBoundary fallbackName="Follow-ups">
            <TasksWidget />
          </ErrorBoundary>
        </div>

        {/* ── Performance Charts ── */}
        <p className="eyebrow fade-up" style={{ marginBottom: 12, paddingLeft: 4, animationDelay: '0.09s' }}>Performance</p>
        <div className="fade-up mb-8" style={{ animationDelay: '0.10s' }}>
          <ErrorBoundary fallbackName="Performance Charts">
            <PerformanceChartsWidget />
          </ErrorBoundary>
        </div>

        {/* ── Personal Stats ── */}
        <div className="fade-up mb-8" style={{ animationDelay: '0.12s' }}>
          <ErrorBoundary fallbackName="Personal Stats">
            <PersonalStatsWidget />
          </ErrorBoundary>
        </div>

        {/* ── Data Widgets Grid ── */}
        <p className="eyebrow fade-up" style={{ marginBottom: 12, paddingLeft: 4, animationDelay: '0.15s' }}>Network</p>
        <div
          className={`fade-up grid gap-5 mb-8 ${isAdmin ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}
          style={{ animationDelay: '0.16s' }}
        >
          {!isForam && (
            <ErrorBoundary fallbackName="Carrier Network">
              <CarrierNetworkWidget />
            </ErrorBoundary>
          )}
          {(isAdmin || isForam) && (
            <ErrorBoundary fallbackName="Lead Database">
              <LeadDatabaseWidget />
            </ErrorBoundary>
          )}
        </div>

        {/* ── Quick Action Cards ── */}
        <p className="eyebrow fade-up" style={{ marginBottom: 12, paddingLeft: 4, animationDelay: '0.19s' }}>Shortcuts</p>
        <div
          className="fade-up grid grid-cols-1 sm:grid-cols-2 gap-5 mb-6"
          style={{ animationDelay: '0.2s' }}
        >
          {[
            {
              path: '/profit',
              icon: DollarSign,
              iconBg: '#f0fdf4', iconBgHover: '#22c55e', iconColor: '#16a34a',
              title: 'Log Profit',
              sub: 'Add new ledger entry',
              arrowColor: '#22c55e',
            },
            {
              path: '/contacts',
              icon: Users,
              iconBg: '#f5f3ff', iconBgHover: '#8b5cf6', iconColor: '#7c3aed',
              title: isForam ? 'My Leads' : 'All Contacts',
              sub: isForam ? 'Browse assigned leads' : 'Browse carriers & leads',
              arrowColor: '#8b5cf6',
            },
            // {
            //   path: '/whatsapp',
            //   icon: MessageSquare,
            //   iconBg: '#ecfdf5', iconBgHover: '#10b981', iconColor: '#047857',
            //   title: 'Open WhatsApp',
            //   sub: 'Chat with clients',
            //   arrowColor: '#10b981',
            // },
          ].map(({ path, icon: Icon, iconBg, iconBgHover, iconColor, title, sub, arrowColor }) => (
            <button
              key={path}
              onClick={() => navigate(path)}
              className="apple-card apple-card-hover pressable group text-left"
              style={{ padding: '20px 22px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 16 }}
            >
              <div
                style={{
                  width: 48, height: 48, borderRadius: 14, flexShrink: 0,
                  background: iconBg,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  transition: 'background 0.25s ease',
                }}
                onMouseEnter={e => (e.currentTarget.style.background = iconBgHover)}
                onMouseLeave={e => (e.currentTarget.style.background = iconBg)}
              >
                <Icon
                  size={22}
                  style={{ color: iconColor, transition: 'color 0.25s ease' }}
                />
              </div>
              <div style={{ flex: 1, overflow: 'hidden' }}>
                <p style={{ fontSize: 15, fontWeight: 600, color: '#1d1d1f', lineHeight: 1.25 }}>{title}</p>
                <p style={{ fontSize: 13, color: '#86868b', marginTop: 2 }}>{sub}</p>
              </div>
              <ArrowUpRight
                size={17}
                style={{ color: '#c7c7cc', flexShrink: 0, transition: 'color 0.2s, transform 0.2s' }}
                className="group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
              />
            </button>
          ))}
        </div>

      </div>
    </div>
  );
}
