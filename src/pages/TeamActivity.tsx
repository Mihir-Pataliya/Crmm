/**
 * Team Activity Dashboard
 * Admin-only page showing:
 *  - Who is currently online / away / offline
 *  - Login history today
 *  - Live activity feed (calls, emails, contacts, jobs)
 *  - Per-user activity summary
 */

import { useState, useEffect } from 'react';
import {
  Users, Clock, Phone, Mail, Briefcase,
  AlertTriangle, UserCheck, Activity, RefreshCw,
  TrendingUp, LogIn, LogOut, Truck
} from 'lucide-react';
import { db } from '../lib/firebase';
import {
  collection, query, limit, onSnapshot,
  getDocs, Timestamp, orderBy
} from 'firebase/firestore';
import { useRole } from '../contexts/RoleContext';
import { useNavigate } from 'react-router-dom';
import { TEAM_CONFIG } from '../config/teamConfig';

function formatDistanceToNow(date: Date, options?: { addSuffix?: boolean }) {
  const now = new Date();
  const diffInSeconds = Math.floor((now.getTime() - date.getTime()) / 1000);
  
  if (diffInSeconds < 60) return options?.addSuffix ? 'just now' : 'less than a minute';
  if (diffInSeconds < 3600) {
    const mins = Math.floor(diffInSeconds / 60);
    return `${mins} minute${mins === 1 ? '' : 's'}${options?.addSuffix ? ' ago' : ''}`;
  }
  if (diffInSeconds < 86400) {
    const hrs = Math.floor(diffInSeconds / 3600);
    return `${hrs} hour${hrs === 1 ? '' : 's'}${options?.addSuffix ? ' ago' : ''}`;
  }
  const days = Math.floor(diffInSeconds / 86400);
  return `${days} day${days === 1 ? '' : 's'}${options?.addSuffix ? ' ago' : ''}`;
}

interface PresenceDoc {
  userId: string;
  email: string;
  name: string;
  status: 'online' | 'away' | 'offline';
  lastSeen: Timestamp;
  heartbeatAt?: Timestamp;
}

interface ActivityLog {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  type: string;
  description: string;
  timestamp: Timestamp;
}

interface UserStat {
  userId: string;
  userName: string;
  userEmail: string;
  loginCount: number;
  callCount: number;
  emailCount: number;
  jobCount: number;
  lastActivity?: Timestamp;
}

const STATUS_COLORS: Record<string, string> = {
  online: 'bg-green-500',
  away:   'bg-yellow-500',
  offline: 'bg-gray-500',
};

const STATUS_LABELS: Record<string, string> = {
  online: 'Online',
  away: 'Away',
  offline: 'Offline',
};

const ACTIVITY_ICONS: Record<string, any> = {
  login:            LogIn,
  logout:           LogOut,
  crm_opened:       Activity,
  call_made:        Phone,
  call_received:    Phone,
  email_sent:       Mail,
  contact_created:  Users,
  deal_created:     Briefcase,
  job_created:      Truck,
  job_updated:      Truck,
  escalation_raised: AlertTriangle,
  page_view:        Activity,
};

const ACTIVITY_COLORS: Record<string, string> = {
  login:            'text-green-500 bg-green-500/10',
  logout:           'text-gray-400 bg-gray-400/10',
  crm_opened:       'text-emerald-500 bg-emerald-500/10',
  call_made:        'text-blue-500 bg-blue-500/10',
  call_received:    'text-indigo-500 bg-indigo-500/10',
  email_sent:       'text-purple-500 bg-purple-500/10',
  contact_created:  'text-cyan-500 bg-cyan-500/10',
  deal_created:     'text-orange-500 bg-orange-500/10',
  job_created:      'text-emerald-500 bg-emerald-500/10',
  job_updated:      'text-teal-500 bg-teal-500/10',
  escalation_raised:'text-red-500 bg-red-500/10',
  page_view:        'text-gray-400 bg-gray-400/10',
};

function timeAgo(ts: Timestamp | undefined): string {
  if (!ts) return 'Unknown';
  try {
    return formatDistanceToNow(ts.toDate(), { addSuffix: true });
  } catch { return 'Unknown'; }
}

const PRESENCE_ONLINE_MS = 45_000;
const PRESENCE_AWAY_MS = 2 * 60_000;

const CONFIG_USERS = Object.entries(TEAM_CONFIG).map(([email, config]) => ({
  name: config.name,
  email,
}));

function timestampToMillis(ts?: Timestamp) {
  try {
    return ts?.toMillis?.() || 0;
  } catch {
    return 0;
  }
}

function derivePresenceStatus(pres?: PresenceDoc): 'online' | 'away' | 'offline' {
  if (!pres) return 'offline';
  const seenAt = timestampToMillis(pres.heartbeatAt || pres.lastSeen);
  if (!seenAt) return 'offline';
  const age = Date.now() - seenAt;
  if (age > PRESENCE_AWAY_MS) return 'offline';
  if (pres.status === 'away' || age > PRESENCE_ONLINE_MS) return 'away';
  return 'online';
}

export default function TeamActivity() {
  const { role, teamMembers } = useRole();
  const navigate = useNavigate();

  const [presence, setPresence] = useState<PresenceDoc[]>([]);
  const [activityFeed, setActivityFeed] = useState<ActivityLog[]>([]);
  const [userStats, setUserStats]       = useState<UserStat[]>([]);
  const [loading, setLoading]           = useState(true);
  const [lastRefresh, setLastRefresh]   = useState(new Date());
  const [selectedTab, setSelectedTab]   = useState<string>('all');
  const [, setPresenceClock] = useState(Date.now());

  // Redirect non-admins
  useEffect(() => {
    if (role && role !== 'admin') {
      navigate('/');
    }
  }, [role]);

  useEffect(() => {
    const timer = window.setInterval(() => setPresenceClock(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // ── Real-time presence ────────────────────────────────────────────────────
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'presence'), snap => {
      const docs = snap.docs.map(d => ({ userId: d.id, ...d.data() } as PresenceDoc));
      setPresence(docs);
      setLastRefresh(new Date());
    }, err => {
      console.error("Presence load error:", err);
    });
    return unsub;
  }, []);

  // ── Live activity feed (last 100 events) ──────────────────────────────────
  useEffect(() => {
    const q = query(
      collection(db, 'activity_log'),
      orderBy('timestamp', 'desc'),
      limit(100)
    );
    const unsub = onSnapshot(q, snap => {
      const docs = snap.docs.map(d => ({ id: d.id, ...d.data() } as ActivityLog));
      setActivityFeed(docs);
      setLoading(false);
      setLastRefresh(new Date());
    }, err => {
      console.error("Activity feed load error:", err);
      setLoading(false);
    });
    return unsub;
  }, []);

  // ── Per-user stats (today) ────────────────────────────────────────────────
  useEffect(() => {
    const loadStats = async () => {
      const snap = await getDocs(
        query(
          collection(db, 'activity_log'),
          orderBy('timestamp', 'desc'),
          limit(100)
        )
      );

      const statsMap: Record<string, UserStat> = {};
      
      // Initialize statsMap for tracked users so they are always visible
      const roster = [
        ...CONFIG_USERS,
        ...teamMembers.map(m => ({ name: m.name, email: m.email })),
        ...presence.map(p => ({ name: p.name, email: p.email })),
      ].filter(member => member.email);

      Array.from(new Map(roster.map(member => [member.email.toLowerCase(), member])).values()).forEach(tu => {
        statsMap[tu.email.toLowerCase()] = {
          userId: tu.email.toLowerCase(),
          userName: tu.name,
          userEmail: tu.email,
          loginCount: 0,
          callCount: 0,
          emailCount: 0,
          jobCount: 0,
        };
      });

      snap.docs.forEach(d => {
        const data = d.data() as ActivityLog;
        const emailKey = data.userEmail?.toLowerCase();
        if (!emailKey) return;

        if (!statsMap[emailKey]) {
          statsMap[emailKey] = {
            userId: data.userId || emailKey,
            userName: data.userName,
            userEmail: data.userEmail,
            loginCount: 0,
            callCount: 0,
            emailCount: 0,
            jobCount: 0,
          };
        }
        const stat = statsMap[emailKey];
        if (data.type === 'login') stat.loginCount++;
        if (data.type === 'crm_opened') stat.loginCount++;
        if (data.type === 'call_made' || data.type === 'call_received') stat.callCount++;
        if (data.type === 'email_sent') stat.emailCount++;
        if (data.type === 'job_created' || data.type === 'job_updated') stat.jobCount++;
        if (!stat.lastActivity) stat.lastActivity = data.timestamp as Timestamp;
      });

      setUserStats(Object.values(statsMap));
    };
    loadStats();
  }, [lastRefresh, presence, teamMembers]);

  // Combine team config list with presence status
  const roster = [
    ...CONFIG_USERS,
    ...teamMembers.map(m => ({ name: m.name, email: m.email, uid: m.uid, createdAt: m.createdAt })),
    ...presence.map(p => ({ name: p.name, email: p.email, uid: p.userId })),
  ].filter(member => member.email);
  const rosterByEmail = Array.from(new Map(roster.map(member => [member.email.toLowerCase(), member])).values());

  const combinedPresence = rosterByEmail.map(tu => {
    const pres = presence.find(p => p.email?.toLowerCase() === tu.email.toLowerCase());
    const dbUser = teamMembers.find(m => m.email.toLowerCase() === tu.email.toLowerCase());
    const status = derivePresenceStatus(pres);
    return {
      userId: dbUser?.uid || tu.email,
      email: tu.email,
      name: dbUser?.name || tu.name,
      status,
      lastSeen: pres?.heartbeatAt || pres?.lastSeen || (dbUser?.createdAt ? Timestamp.fromDate(new Date(dbUser.createdAt)) : undefined),
    };
  }).sort((a, b) => {
    const rank = { online: 0, away: 1, offline: 2 };
    return rank[a.status] - rank[b.status] || a.name.localeCompare(b.name);
  });

  const onlineCount  = combinedPresence.filter(p => p.status === 'online').length;
  const awayCount    = combinedPresence.filter(p => p.status === 'away').length;
  const offlineCount = combinedPresence.filter(p => p.status === 'offline').length;

  const todayActivity = activityFeed.filter(a => {
    if (!a.timestamp) return false;
    const d = a.timestamp.toDate?.();
    if (!d) return false;
    const today = new Date(); today.setHours(0,0,0,0);
    return d >= today;
  });

  return (
    <div className="min-h-screen" style={{ background: 'var(--color-bg)' }}>
      <div className="max-w-6xl mx-auto px-6 py-8 space-y-6 pb-16">

      {/* Header */}
      <div className="flex items-center justify-between fade-up">
        <div>
          <nav className="flex items-center gap-1.5 text-xs mb-2" style={{ color: '#94a3b8' }}>
            <span style={{ fontWeight: 600 }}>Team</span>
            <span>›</span>
            <span style={{ color: '#f97316', fontWeight: 700 }}>Activity Monitor</span>
          </nav>
          <h1 style={{ fontSize: 28, fontWeight: 900, color: '#0f172a', letterSpacing: '-0.04em', margin: 0, lineHeight: 1.1 }}>
            Team Activity
          </h1>
          <p style={{ color: '#64748b', fontSize: 14, marginTop: 6, fontWeight: 500 }}>
            Live monitoring — who's online, what they're doing
          </p>
        </div>
        <div className="flex items-center" style={{ gap: 12 }}>
          <span style={{ fontSize: 12, color: '#94a3b8', fontWeight: 500 }}>
            Updated {formatDistanceToNow(lastRefresh, { addSuffix: true })}
          </span>
          <button
            onClick={() => setLastRefresh(new Date())}
            className="flex items-center"
            style={{
              gap: 7, padding: '8px 16px',
              background: '#fff', color: '#374151',
              border: '1px solid rgba(0,0,0,0.08)',
              borderRadius: 12, fontSize: 13, fontWeight: 700,
              boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
              cursor: 'pointer',
              transition: 'all 0.2s ease',
            }}
          >
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      {/* ── Presence Overview Cards ── */}
      <div className="grid grid-cols-3 gap-4">
        {[
          { label: 'Online Now',  count: onlineCount,  color: 'from-green-500 to-emerald-600',  icon: UserCheck, bg: 'bg-green-50 border-green-200' },
          { label: 'Away',        count: awayCount,    color: 'from-yellow-500 to-amber-600',   icon: Clock,     bg: 'bg-yellow-50 border-yellow-200' },
          { label: 'Offline',     count: offlineCount, color: 'from-gray-400 to-gray-600',      icon: Users,     bg: 'bg-gray-50 border-gray-200' },
        ].map(({ label, count, color, icon: Icon, bg }) => (
          <div key={label} className={`${bg} border rounded-2xl p-5 flex items-center gap-4`}>
            <div className={`w-12 h-12 rounded-xl bg-gradient-to-br ${color} flex items-center justify-center shadow-md flex-shrink-0`}>
              <Icon size={22} className="text-white" />
            </div>
            <div>
              <p className="text-3xl font-black text-gray-900">{count}</p>
              <p className="text-sm text-gray-500 font-medium">{label}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-12 gap-6">

        {/* ── Left: Who's Online ── */}
        <div className="col-span-12 lg:col-span-4 space-y-4">

          {/* Live Presence */}
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
              <h3 className="font-black text-gray-900 text-sm">Live Presence</h3>
            </div>
            <div className="divide-y divide-gray-50">
              {combinedPresence.length === 0 ? (
                <div className="p-6 text-center text-gray-400 text-sm">
                  No team members tracked yet.
                </div>
              ) : (
                combinedPresence.map(p => (
                  <div key={p.userId} className="flex items-center gap-3 px-5 py-3.5">
                    <div className="relative flex-shrink-0">
                      <div className="w-9 h-9 rounded-full bg-gradient-to-br from-orange-400 to-orange-600 flex items-center justify-center text-white text-xs font-black">
                        {(p.name || p.email)?.[0]?.toUpperCase() || '?'}
                      </div>
                      <div className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${STATUS_COLORS[p.status] || 'bg-gray-400'}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-gray-900 truncate">{p.name || p.email}</p>
                      <p className="text-xs text-gray-400 truncate">{p.email}</p>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        p.status === 'online' ? 'bg-green-100 text-green-700' :
                        p.status === 'away'   ? 'bg-yellow-100 text-yellow-700' :
                                                'bg-gray-100 text-gray-500'
                      }`}>
                        {STATUS_LABELS[p.status]}
                      </span>
                      <p className="text-[10px] text-gray-400 mt-0.5">{p.lastSeen ? timeAgo(p.lastSeen as Timestamp) : 'Never'}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Today's Stats per user */}
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-2">
              <TrendingUp size={15} className="text-orange-500" />
              <h3 className="font-black text-gray-900 text-sm">Today's Activity</h3>
              <span className="text-xs text-gray-400 ml-auto">{todayActivity.length} events</span>
            </div>
            {userStats.length === 0 ? (
              <div className="p-6 text-center text-gray-400 text-sm">No activity today yet.</div>
            ) : (
              <div className="divide-y divide-gray-50">
                {userStats.map(stat => (
                  <div key={stat.userId} className="px-5 py-4">
                    <div className="flex items-center gap-2 mb-2">
                      <div className="w-7 h-7 rounded-full bg-gradient-to-br from-orange-400 to-orange-600 flex items-center justify-center text-white text-[10px] font-black flex-shrink-0">
                        {(stat.userName)?.[0]?.toUpperCase() || '?'}
                      </div>
                      <p className="text-sm font-bold text-gray-900 truncate">{stat.userName}</p>
                    </div>
                    <div className="grid grid-cols-4 gap-2 text-center">
                      {[
                        { icon: LogIn,  val: stat.loginCount, label: 'Logins', color: 'text-green-600' },
                        { icon: Phone,  val: stat.callCount,  label: 'Calls',  color: 'text-blue-600' },
                        { icon: Mail,   val: stat.emailCount, label: 'Emails', color: 'text-purple-600' },
                        { icon: Truck,  val: stat.jobCount,   label: 'Jobs',   color: 'text-orange-600' },
                      ].map(({ icon: Icon, val, label, color }) => (
                        <div key={label} className="bg-gray-50 rounded-xl p-2">
                          <Icon size={12} className={`${color} mx-auto mb-1`} />
                          <p className={`text-lg font-black ${color}`}>{val}</p>
                          <p className="text-[9px] text-gray-400">{label}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ── Right: Live Activity Feed ── */}
        <div className="col-span-12 lg:col-span-8">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-2">
              <Activity size={15} className="text-orange-500" />
              <h3 className="font-black text-gray-900 text-sm">Live Activity Feed</h3>
              <div className="ml-auto flex items-center gap-1.5">
                <div className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                <span className="text-xs text-red-500 font-bold">LIVE</span>
              </div>
            </div>

            {/* Tabs for individual users */}
            <div className="flex gap-2 p-3 border-b border-gray-100 overflow-x-auto bg-gray-50/50">
              <button 
                onClick={() => setSelectedTab('all')}
                className={`px-4 py-1.5 text-sm font-bold rounded-lg transition-colors whitespace-nowrap border ${selectedTab === 'all' ? 'bg-white border-orange-200 text-orange-600 shadow-sm' : 'bg-transparent border-transparent text-gray-500 hover:bg-gray-100 hover:text-gray-700'}`}
              >
                All Team
              </button>
              {rosterByEmail.map(tu => (
                <button
                  key={tu.email}
                  onClick={() => setSelectedTab(tu.email)}
                  className={`px-4 py-1.5 text-sm font-bold rounded-lg transition-colors whitespace-nowrap border ${selectedTab === tu.email ? 'bg-white border-orange-200 text-orange-600 shadow-sm' : 'bg-transparent border-transparent text-gray-500 hover:bg-gray-100 hover:text-gray-700'}`}
                >
                  {tu.name}
                </button>
              ))}
            </div>

            {loading ? (
              <div className="flex items-center justify-center h-64">
                <div className="w-8 h-8 border-4 border-orange-500/30 border-t-orange-500 rounded-full animate-spin" />
              </div>
            ) : activityFeed.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-64 text-gray-400">
                <Activity size={32} className="mb-3 opacity-30" />
                <p className="text-sm font-bold">No activity recorded yet</p>
                <p className="text-xs mt-1">Activity appears here as team members work</p>
              </div>
            ) : (
              <div className="divide-y divide-gray-50 max-h-[600px] overflow-y-auto">
                {activityFeed
                  .filter(event => selectedTab === 'all' || event.userEmail?.toLowerCase() === selectedTab.toLowerCase())
                  .map(event => {
                  const Icon = ACTIVITY_ICONS[event.type] || Activity;
                  const colorClass = ACTIVITY_COLORS[event.type] || 'text-gray-400 bg-gray-400/10';
                  return (
                    <div key={event.id} className="flex items-start gap-3 px-5 py-3.5 hover:bg-gray-50 transition-colors">
                      <div className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5 ${colorClass}`}>
                        <Icon size={14} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-gray-900 truncate">
                            {event.userName}
                          </span>
                          <span className="text-xs text-gray-400 truncate flex-1">
                            {event.description}
                          </span>
                        </div>
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          {timeAgo(event.timestamp)}
                          {event.userEmail && (
                            <span className="ml-2 text-gray-300">· {event.userEmail}</span>
                          )}
                        </p>
                      </div>
                      <div className="flex-shrink-0">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${colorClass}`}>
                          {event.type.replace(/_/g, ' ')}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      </div>
    </div>
  );
}
