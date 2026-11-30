import React, { useMemo } from 'react';
import { Phone, Clock, PhoneMissed, MessageSquare, Users, User } from 'lucide-react';
import { useRole } from '../../contexts/RoleContext';

interface TelephonyAnalyticsProps {
  analytics: {
    totalCalls: number;
    avgDuration: string;
    missedRate: number | string;
    smsContacts: number;
  };
  callLogs?: any[];
  allCallLogs?: any[];
  // Phase B6: full-history per-rep stats from GET /api/twilio/rep-stats.
  // When present, the Talk cards aggregate from this instead of the
  // visible paginated slice.
  repStats?: any[] | null;
  contacts?: any[];
  selectedRep?: string;
  onSelectRep?: (repId: string) => void;
}

export const TelephonyAnalytics = React.memo(function TelephonyAnalytics({ 
  analytics, 
  callLogs = [], 
  allCallLogs = [],
  repStats = null,
  contacts = [],
  selectedRep = 'all',
  onSelectRep
}: TelephonyAnalyticsProps) {
  const { isAdmin, isTeamLead, teamMembers } = useRole();

  // Helper: Format seconds to human readable
  const formatSeconds = (totalSec: number): string => {
    if (totalSec <= 0) return '0s';
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = Math.floor(totalSec % 60);
    const parts = [];
    if (hrs > 0) parts.push(`${hrs}h`);
    if (mins > 0) parts.push(`${mins}m`);
    if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);
    return parts.join(' ');
  };

  const logsForActivity = allCallLogs && allCallLogs.length > 0 ? allCallLogs : callLogs;

  // Aggregate user calling activity with real user profiles.
  // Phase B6: prefer the dedicated full-history repStats source when the
  // parent fetched it; otherwise fall back to the visible slice aggregation.
  const userActivity = useMemo(() => {
    if (repStats && repStats.length > 0) {
      return [...repStats].sort((a, b) => (b.calls || 0) - (a.calls || 0));
    }
    const memberMap = new Map();
    (teamMembers || []).forEach(m => {
      if (m.uid) memberMap.set(m.uid, m);
    });

    const map: Record<string, { userId: string; userName: string; userEmail: string; userRole: string; calls: number; durationSec: number }> = {};
    
    logsForActivity.forEach(log => {
      const uid = log.userId || 'unassigned';
      const matchedMember = memberMap.get(uid) || (log.userEmail ? Array.from(memberMap.values()).find((m: any) => m.email?.toLowerCase() === log.userEmail?.toLowerCase()) : undefined);

      let name = log.userName || log.agent;
      if (!name) {
        if (matchedMember?.name) {
          name = matchedMember.name;
        } else if (matchedMember?.email) {
          name = matchedMember.email.split('@')[0];
        } else if (uid === 'unassigned') {
          name = 'Direct / Webhook';
        } else {
          name = 'Sales Rep';
        }
      }

      const email = matchedMember?.email || log.userEmail || '';
      const role = matchedMember?.role ? matchedMember.role.replace('_', ' ') : 'Sales Rep';
      const repKey = matchedMember?.uid || uid;

      if (!map[repKey]) {
        map[repKey] = { userId: repKey, userName: name, userEmail: email, userRole: role, calls: 0, durationSec: 0 };
      }
      
      map[repKey].calls += 1;
      const sec = typeof log.duration === 'number' ? log.duration : parseInt(log.duration || '0', 10) || 0;
      map[repKey].durationSec += sec;
    });

    return Object.values(map).sort((a, b) => b.calls - a.calls);
  }, [logsForActivity, teamMembers, repStats]);

  return (
    <div className="space-y-6 mb-8 font-sans">
      {/* ── Top Summary KPIs ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {/* Total Calls */}
        <div className="bg-white/70 backdrop-blur-md p-6 rounded-3xl border border-slate-200/80 shadow-sm hover:shadow-xl hover:scale-[1.01] transition-all duration-300 ease-out group flex items-center justify-between">
          <div>
            <p className="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest mb-1.5">Total Calls</p>
            <h3 className="text-3xl font-black text-slate-900">{analytics.totalCalls}</h3>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-orange-50 text-orange-500 flex items-center justify-center group-hover:bg-orange-500 group-hover:text-white transition-all shadow-sm">
            <Phone size={20} />
          </div>
        </div>

        {/* Talk Time */}
        <div className="bg-white/70 backdrop-blur-md p-6 rounded-3xl border border-slate-200/80 shadow-sm hover:shadow-xl hover:scale-[1.01] transition-all duration-300 ease-out group flex items-center justify-between">
          <div>
            <p className="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest mb-1.5">Talk Time</p>
            <h3 className="text-3xl font-black text-slate-900">{analytics.avgDuration}</h3>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-500 flex items-center justify-center group-hover:bg-indigo-500 group-hover:text-white transition-all shadow-sm">
            <Clock size={20} />
          </div>
        </div>

        {/* Missed Rate */}
        <div className="bg-white/70 backdrop-blur-md p-6 rounded-3xl border border-slate-200/80 shadow-sm hover:shadow-xl hover:scale-[1.01] transition-all duration-300 ease-out group flex items-center justify-between">
          <div>
            <p className="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest mb-1.5">Missed Rate</p>
            <h3 className="text-3xl font-black text-slate-900">{analytics.missedRate}%</h3>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-500 flex items-center justify-center group-hover:bg-red-500 group-hover:text-white transition-all shadow-sm">
            <PhoneMissed size={20} />
          </div>
        </div>

        {/* SMS Threads */}
        <div className="bg-white/70 backdrop-blur-md p-6 rounded-3xl border border-slate-200/80 shadow-sm hover:shadow-xl hover:scale-[1.01] transition-all duration-300 ease-out group flex items-center justify-between">
          <div>
            <p className="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest mb-1.5">SMS Threads</p>
            <h3 className="text-3xl font-black text-slate-900">{analytics.smsContacts}</h3>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-500 flex items-center justify-center group-hover:bg-emerald-500 group-hover:text-white transition-all shadow-sm">
            <MessageSquare size={20} />
          </div>
        </div>
      </div>

      {/* ── User Call Activity (Admin & Team Lead Only) ── */}
      {(callLogs.length > 0 || logsForActivity.length > 0) && (isAdmin || isTeamLead) && userActivity.length > 0 && (
        <div className="bg-white/80 backdrop-blur-md p-6 rounded-3xl border border-slate-200/80 shadow-sm">
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-orange-100 text-orange-600 flex items-center justify-center">
                <Users size={16} />
              </div>
              <div>
                <h4 className="text-base font-extrabold text-slate-900">Calls by Sales Rep / User</h4>
                <p className="text-xs text-slate-500 font-medium">
                  {onSelectRep ? 'Click a rep card to isolate their records' : 'Tracking calls made per team member'}
                </p>
              </div>
            </div>

            {selectedRep && selectedRep !== 'all' && onSelectRep && (
              <button
                onClick={() => onSelectRep('all')}
                className="px-3 py-1.5 text-xs font-bold text-orange-600 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded-xl transition-all shadow-sm active:scale-95"
              >
                Clear Filter (Show All)
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {userActivity.map((usr) => {
              const initials = usr.userName.slice(0, 2).toUpperCase();
              const isSelected = Boolean(
                selectedRep && 
                selectedRep !== 'all' && 
                (selectedRep === usr.userId || (usr.userEmail && selectedRep.toLowerCase() === usr.userEmail.toLowerCase()))
              );

              return (
                <div 
                  key={usr.userId} 
                  onClick={() => onSelectRep && onSelectRep(isSelected ? 'all' : usr.userId)}
                  className={`flex items-center justify-between p-3.5 rounded-2xl border transition-all ${
                    onSelectRep ? 'cursor-pointer hover:shadow-md active:scale-[0.99]' : ''
                  } ${
                    isSelected 
                      ? 'bg-orange-50/80 border-orange-400 ring-2 ring-orange-500/30 shadow-sm' 
                      : 'bg-slate-50 border-slate-100 hover:bg-slate-100/70 hover:border-slate-200'
                  }`}
                  role={onSelectRep ? 'button' : undefined}
                  title={onSelectRep ? (isSelected ? 'Click to show all sales reps' : `Click to filter calls by ${usr.userName}`) : undefined}
                >
                  <div className="flex items-center gap-3">
                    <div className={`w-9 h-9 rounded-full font-bold flex items-center justify-center text-xs transition-colors ${
                      isSelected ? 'bg-orange-500 text-white shadow-sm' : 'bg-orange-100 text-orange-700'
                    }`}>
                      {initials}
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <p className={`text-sm font-bold ${isSelected ? 'text-orange-950 font-extrabold' : 'text-slate-900'}`}>{usr.userName}</p>
                        {isSelected && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-black uppercase tracking-wider bg-orange-500 text-white">Active</span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 font-medium">
                        {usr.userEmail ? `${usr.userRole} • ${usr.userEmail}` : usr.userRole}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold border transition-colors ${
                      isSelected 
                        ? 'bg-orange-100 text-orange-700 border-orange-300' 
                        : 'bg-orange-50 text-orange-600 border-orange-200'
                    }`}>
                      {usr.calls} {usr.calls === 1 ? 'call' : 'calls'}
                    </span>
                    <p className="text-xs text-slate-500 font-semibold mt-1">Talk: {formatSeconds(usr.durationSec)}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});

