import { useState, useEffect } from 'react';
import { db, collection, onSnapshot, getDocs, writeBatch, doc } from '../lib/firebase';
import { query, where } from 'firebase/firestore';
import { useRole } from '../contexts/RoleContext';
import { useNavigate } from 'react-router-dom';
import { TrendingUp, Plus, ArrowRight, Filter, UserPlus, ChevronRight, Scale, Zap, Award, RefreshCw } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { toast } from '../lib/toast';
import AddAgentModal from '../components/profit/AddAgentModal';
import { isJobAssignedToUser, getUserAgentId, getUserAliases } from '../lib/userScope';
import { TEAM_CONFIG } from '../config/teamConfig';

interface ProfitEntry {
  id: string;
  agentId: string;
  agentName: string;
  customerPrice: number;
  freightCost: number;
  netProfit: number;
  dateStr: string;
}

function safeDate(val: any): string {
  if (!val) return '';
  if (typeof val === 'string') return val.split('T')[0];
  if (val?.toDate) return val.toDate().toISOString().split('T')[0];
  if (val?.seconds) return new Date(val.seconds * 1000).toISOString().split('T')[0];
  return '';
}

interface AgentSummary {
  agentId: string;
  agentName: string;
  totalJobs: number;
  totalCustomerPrice: number;
  totalFreightCost: number;
  totalNetProfit: number;
}

export default function ProfitCenter() {
  const { user } = useAuth();
  const { isAdmin, isTeamLead } = useRole();
  const navigate = useNavigate();

  const [entries, setEntries] = useState<ProfitEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [showMyDataOnly, setShowMyDataOnly] = useState(false);
  const [timeRange, setTimeRange] = useState<'30d' | '3m' | '6m' | 'custom' | 'all'>('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [isAddAgentOpen, setIsAddAgentOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  // Live list of all agents from Firestore 'agents' collection
  const [allAgents, setAllAgents] = useState<{id: string; name: string}[]>([]);

  const handleSyncLedger = async () => {
    setIsSyncing(true);
    try {
      // Load all agents dynamically from Firestore (not hardcoded)
      const agentsSnap = await getDocs(collection(db, 'agents'));
      const validAgents: Record<string, string> = {};
      agentsSnap.forEach(d => {
        const agentData = d.data();
        const agentName = (agentData.name as string || '').toLowerCase().trim();
        if (agentName) validAgents[agentName] = d.id;
      });
      // Always include the core agents as fallback
      ['natasha', 'carwyn', 'aldo', 'kristy', 'sam'].forEach(n => {
        if (!validAgents[n]) validAgents[n] = n;
      });

      const snap = await getDocs(collection(db, 'freight_jobs'));
      let count = 0;
      const batch = writeBatch(db);

      snap.forEach(d => {
        const data = d.data();
        const assignedToName = data.assignedTo?.toLowerCase().trim();
        if (assignedToName && validAgents[assignedToName]) {
          const correctId = validAgents[assignedToName];
          if (data.assignedToId !== correctId) {
            batch.update(doc(db, 'freight_jobs', d.id), { assignedToId: correctId });
            count++;
          }
        }
      });

      if (count > 0) {
        await batch.commit();
        toast.success(`Successfully synced ${count} agent jobs!`);
      } else {
        toast.success('Ledger is already perfectly synced!');
      }
    } catch (err) {
      console.error('Sync error:', err);
      toast.error('Failed to sync ledger data.');
    } finally {
      setIsSyncing(false);
    }
  };

  const DEFAULT_AGENTS = [
    { id: 'natasha', name: 'Natasha' },
    { id: 'carwyn',  name: 'Carwyn' },
    { id: 'aldo',    name: 'Aldo' },
    { id: 'kristy',  name: 'Kristy' },
    { id: 'sam',     name: 'Sam' },
    { id: 'foram',   name: 'Foram' },
    { id: 'meshwa',  name: 'Meshwa' },
  ];

  // Subscribe to agents collection — picks up any agent added via ADD AGENT
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'agents'), (snap) => {
      const list = snap.docs
        .map(d => ({ id: d.id, name: d.data().name as string }))
        .filter(a => a.name);
      
      const map = new Map<string, { id: string; name: string }>();
      DEFAULT_AGENTS.forEach(a => map.set(a.name.toLowerCase().trim(), a));
      list.forEach(a => map.set(a.name.toLowerCase().trim(), a));
      setAllAgents(Array.from(map.values()));
    }, (err) => {
      console.warn('[ProfitCenter] Agents snapshot fallback:', err);
      setAllAgents(DEFAULT_AGENTS);
    });
    return unsub;
  }, []);

  useEffect(() => {
    const qProfit = collection(db, 'freight_jobs') as any;
    // Removed the filter so all users can see all profits across the company
    
    // Build a lookup map from agent names to IDs dynamically
    const agentNameToId = Object.fromEntries(
      allAgents.map(a => [a.name.toLowerCase().trim(), a.id])
    );

    const unsubscribe = onSnapshot(qProfit, (snapshot: any) => {
      const data = snapshot.docs
        .filter((doc: any) => {
          const d = doc.data();
          if (d.status === 'cancelled') return false;
          // Non-admin sales reps strictly only see their own assigned jobs in the ledger
          if (!isAdmin) {
            return isJobAssignedToUser(d, user);
          }
          return true;
        })
        .map((doc: any) => {
          const d = doc.data();
          const cxPrice = Number(d.customerPrice || 0);
          const frCost = Number(d.carrierCost || 0);
          const dateStr = safeDate(d.bookedDate) || safeDate(d.createdAt) || '';
          const agentName = d.assignedTo || 'Unassigned';
          const nameLower = agentName.toLowerCase().trim();
          let agentId = agentNameToId[nameLower] || d.assignedToId;
          if (!agentId || agentId === 'unassigned') {
            agentId = nameLower || 'unassigned';
          }
          // Non-admin sales reps roll all their assigned jobs into their canonical profile
          if (!isAdmin) {
            agentId = getUserAgentId(user);
          }

          return {
            id: doc.id,
            agentId: agentId || 'unassigned',
            agentName: agentName,
            customerPrice: cxPrice,
            freightCost: frCost,
            netProfit: Number(d.profit || (cxPrice - frCost) || 0),
            dateStr
          };
        });
      setEntries(data as ProfitEntry[]);
      setLoading(false);
    }, (error: any) => {
      console.error("Error loading profit ledger:", error);
      setLoading(false);
    });
    return () => unsubscribe();
  }, [user, isAdmin, isTeamLead, allAgents]);

  const filteredEntries = (() => {
    const base = showMyDataOnly && user 
      ? entries.filter(e => 
          e.agentId === user.uid || 
          (user.displayName && e.agentName.toLowerCase() === user.displayName.toLowerCase())
        ) 
      : entries;

    if (timeRange === 'all') return base;

    const now = new Date();
    now.setHours(23, 59, 59, 999);
    
    if (timeRange === 'custom') {
      const start = customStart ? new Date(customStart + 'T00:00:00') : null;
      const end = customEnd ? new Date(customEnd + 'T23:59:59') : null;
      return base.filter(e => {
        if (!e.dateStr) return false;
        const d = new Date(e.dateStr + 'T12:00:00');
        if (start && d < start) return false;
        if (end && d > end) return false;
        return true;
      });
    }

    const cutoff = new Date(now);
    if (timeRange === '30d') cutoff.setDate(now.getDate() - 30);
    else if (timeRange === '3m') cutoff.setMonth(now.getMonth() - 3);
    else if (timeRange === '6m') cutoff.setMonth(now.getMonth() - 6);
    cutoff.setHours(0, 0, 0, 0);

    return base.filter(e => {
      if (!e.dateStr) return false;
      const d = new Date(e.dateStr + 'T12:00:00');
      return d >= cutoff && d <= now;
    });
  })();

  // Build agent summaries from freight jobs
  const jobSummaries: Record<string, AgentSummary> = filteredEntries.reduce((acc, entry) => {
    const key = entry.agentId || 'unassigned';
    if (!acc[key]) {
      acc[key] = {
        agentId: entry.agentId || 'unassigned',
        agentName: entry.agentName || 'Unassigned',
        totalJobs: 0,
        totalCustomerPrice: 0,
        totalFreightCost: 0,
        totalNetProfit: 0,
      };
    }
    acc[key].totalJobs += 1;
    acc[key].totalCustomerPrice += entry.customerPrice || 0;
    acc[key].totalFreightCost += entry.freightCost || 0;
    acc[key].totalNetProfit += entry.netProfit || 0;
    return acc;
  }, {} as Record<string, AgentSummary>);

  // Merge in agents: admin sees all agents, sales rep only sees themselves
  if (!isAdmin) {
    const myAgentId = getUserAgentId(user);
    const myAgentName = user?.displayName || (user?.email && TEAM_CONFIG[user.email]?.name) || 'My Profile';
    if (!jobSummaries[myAgentId] && Object.keys(jobSummaries).length === 0) {
      jobSummaries[myAgentId] = {
        agentId: myAgentId,
        agentName: myAgentName,
        totalJobs: 0,
        totalCustomerPrice: 0,
        totalFreightCost: 0,
        totalNetProfit: 0,
      };
    }
  } else {
    // Admin: merge in ALL known agents — even those with 0 jobs so they appear in the ledger
    allAgents.forEach(agent => {
      if (!jobSummaries[agent.id]) {
        jobSummaries[agent.id] = {
          agentId: agent.id,
          agentName: agent.name,
          totalJobs: 0,
          totalCustomerPrice: 0,
          totalFreightCost: 0,
          totalNetProfit: 0,
        };
      }
    });
  }

  const myAgentId = getUserAgentId(user).toLowerCase().trim();
  const userAliases = getUserAliases(user);

  const agentSummaries: AgentSummary[] = Object.values(jobSummaries)
    .filter(a => {
      if (isAdmin) return true;
      const aId = (a.agentId || '').toLowerCase().trim();
      const aName = (a.agentName || '').toLowerCase().trim();
      return aId === myAgentId || userAliases.has(aId) || userAliases.has(aName) || (myAgentId.length >= 3 && aName.includes(myAgentId));
    })
    .sort((a, b) => b.totalNetProfit - a.totalNetProfit);

  // Grand Totals
  const grandTotalJobs = agentSummaries.reduce((sum, a) => sum + a.totalJobs, 0);
  const grandTotalPrice = agentSummaries.reduce((sum, a) => sum + a.totalCustomerPrice, 0);
  const grandTotalFreight = agentSummaries.reduce((sum, a) => sum + a.totalFreightCost, 0);
  const grandTotalProfit = agentSummaries.reduce((sum, a) => sum + a.totalNetProfit, 0);

  const marginPercentage = grandTotalPrice > 0 ? (grandTotalProfit / grandTotalPrice) * 100 : 0;

  return (
    <div className="h-[calc(100vh-58px)] overflow-y-auto custom-scrollbar" style={{ background: 'var(--color-bg)' }}>
      <div className="page-transition" style={{ padding: '24px 24px 40px', maxWidth: 1600, margin: '0 auto' }}>
        
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <nav className="flex items-center gap-1 text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-1">
              <span>Hume Freight</span>
              <ChevronRight size={10} />
              <span className="text-orange-500">Profit Center</span>
            </nav>
            <h1 className="text-2xl font-black text-slate-800 tracking-tight">
              {isAdmin ? 'Team Performance Ledger' : 'My Performance Ledger'}
            </h1>
            <p className="text-slate-500 text-xs mt-0.5 font-medium">
              {isAdmin
                ? 'Real-time sales profit margins and carrier ledger analysis.'
                : 'Your personal sales profit margins and job ledger analysis.'}
            </p>
          </div>

          <div className="flex items-center gap-3 flex-wrap justify-end">
            <select
              value={timeRange}
              onChange={(e) => setTimeRange(e.target.value as any)}
              className="px-3 py-2 text-[10px] font-extrabold uppercase tracking-wider rounded-xl transition-all border border-slate-200 bg-white text-slate-600 focus:outline-none focus:ring-2 focus:ring-orange-500 cursor-pointer"
            >
              <option value="all">All Time</option>
              <option value="30d">Last 30 Days</option>
              <option value="3m">3 Months</option>
              <option value="6m">6 Months</option>
              <option value="custom">Custom</option>
            </select>
            
            {timeRange === 'custom' && (
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="px-2 py-1.5 text-[10px] font-bold text-slate-600 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-orange-500"
                />
                <span className="text-slate-400 text-[10px]">to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="px-2 py-1.5 text-[10px] font-bold text-slate-600 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-orange-500"
                />
              </div>
            )}

            {isAdmin && (
              <button
                onClick={() => setShowMyDataOnly(!showMyDataOnly)}
                className={`flex items-center gap-1.5 px-4 py-2 text-[10px] font-extrabold uppercase tracking-wider rounded-xl transition-all border cursor-pointer ${
                  showMyDataOnly 
                    ? 'bg-orange-50 border-orange-200 text-orange-600' 
                    : 'bg-white border-slate-200 text-slate-500 hover:text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Filter size={12} />
                {showMyDataOnly ? 'My Ledger Only' : 'All Ledger Data'}
              </button>
            )}
            
            {isAdmin && (
              <button
                onClick={handleSyncLedger}
                disabled={isSyncing}
                className={`flex items-center gap-1.5 px-4 py-2 text-[10px] font-extrabold uppercase tracking-wider rounded-xl transition-all border cursor-pointer ${
                  isSyncing
                    ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                    : 'bg-white border-indigo-200 text-indigo-600 hover:bg-indigo-50 hover:text-indigo-700'
                }`}
              >
                <RefreshCw size={12} className={isSyncing ? 'animate-spin' : ''} />
                {isSyncing ? 'Syncing...' : 'Sync Ledger'}
              </button>
            )}

            {isAdmin && (
              <button
                onClick={() => setIsAddAgentOpen(true)}
                className="flex items-center gap-1.5 px-4 py-2 text-[10px] font-extrabold uppercase tracking-wider rounded-xl bg-gradient-to-r from-orange-500 to-red-500 hover:from-orange-600 hover:to-red-600 text-white shadow-sm shadow-orange-500/10 hover:shadow-md transition-all cursor-pointer"
              >
                <UserPlus size={12} /> Add Agent
              </button>
            )}
          </div>
        </div>

        {/* Dynamic Profit Analytics Summary Widgets */}
        {!loading && agentSummaries.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6 animate-card-fade">
            <div className="bg-gradient-to-br from-green-500/5 to-emerald-600/5 border border-green-500/10 p-4 rounded-2xl flex items-center justify-between glow-green">
              <div>
                <span className="text-[9px] font-black text-green-700/60 uppercase tracking-widest block mb-1">Gross Revenue</span>
                <span className="text-xl font-black text-green-800">
                  ${grandTotalPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
                <span className="text-[10px] text-green-600/90 font-bold block mt-1.5">Total customer billings</span>
              </div>
              <div className="w-9 h-9 rounded-xl bg-green-500/10 text-green-600 flex items-center justify-center">
                <TrendingUp size={16} />
              </div>
            </div>

            <div className="bg-gradient-to-br from-blue-500/5 to-indigo-600/5 border border-blue-500/10 p-4 rounded-2xl flex items-center justify-between glow-blue">
              <div>
                <span className="text-[9px] font-black text-blue-700/60 uppercase tracking-widest block mb-1">Carrier Surcharges</span>
                <span className="text-xl font-black text-blue-800">
                  ${grandTotalFreight.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
                <span className="text-[10px] text-blue-600/90 font-bold block mt-1.5">Total freight operating costs</span>
              </div>
              <div className="w-9 h-9 rounded-xl bg-blue-500/10 text-blue-600 flex items-center justify-center">
                <Scale size={16} />
              </div>
            </div>

            <div className="bg-gradient-to-br from-emerald-500/5 to-teal-600/5 border border-emerald-500/10 p-4 rounded-2xl flex items-center justify-between glow-green">
              <div>
                <span className="text-[9px] font-black text-emerald-700/60 uppercase tracking-widest block mb-1">Combined Net Profit</span>
                <span className="text-xl font-black text-emerald-800">
                  {grandTotalProfit < 0 ? '-' : ''}${Math.abs(grandTotalProfit).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
                <span className="text-[10px] text-emerald-600/90 font-bold block mt-1.5">Sales operating profit</span>
              </div>
              <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
                <Zap size={16} />
              </div>
            </div>

            <div className="bg-gradient-to-br from-indigo-500/5 to-purple-600/5 border border-indigo-500/10 p-4 rounded-2xl flex items-center justify-between glow-teams">
              <div>
                <span className="text-[9px] font-black text-indigo-700/60 uppercase tracking-widest block mb-1">Operating Margin</span>
                <span className="text-xl font-black text-indigo-800">
                  {marginPercentage.toFixed(1)}%
                </span>
                <span className="text-[10px] text-indigo-600/90 font-bold block mt-1.5">Average profit yield per leg</span>
              </div>
              <div className="w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-600 flex items-center justify-center">
                <Award size={16} />
              </div>
            </div>
          </div>
        )}

        {/* Table Container */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden animate-card-fade">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/50">
                  <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest border-b border-slate-100">Agent Details</th>
                  <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest border-b border-slate-100 text-center">Total Jobs</th>
                  <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest border-b border-slate-100 text-right">Customer Billings</th>
                  <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest border-b border-slate-100 text-right">Freight Cost</th>
                  <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest border-b border-slate-100 text-right">Net Profit</th>
                  <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest border-b border-slate-100 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center text-slate-400 font-bold text-xs">Loading performance ledger...</td>
                  </tr>
                ) : agentSummaries.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center text-slate-400 font-bold text-xs">No ledger records matches your query.</td>
                  </tr>
                ) : (
                  agentSummaries.map((agent, idx) => (
                    <tr 
                      key={agent.agentId} 
                      className="hover:bg-slate-50/40 transition-colors group animate-card-fade"
                      style={{ 
                        willChange: 'transform',
                        animationDelay: `${idx * 30}ms` 
                      }}
                    >
                      <td className="px-6 py-4.5">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-black text-xs border border-slate-200/50">
                            {agent.agentName.substring(0, 2).toUpperCase()}
                          </div>
                          <span className="font-bold text-slate-800 text-sm">{agent.agentName}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4.5 text-center">
                        <span className="bg-slate-100 text-slate-600 px-2.5 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wide">
                          {agent.totalJobs} jobs
                        </span>
                      </td>
                      <td className="px-6 py-4.5 text-right font-bold text-slate-600 text-xs">
                        ${agent.totalCustomerPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-6 py-4.5 text-right font-bold text-slate-600 text-xs">
                        ${agent.totalFreightCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-6 py-4.5 text-right">
                        <span className={`font-black text-sm ${agent.totalNetProfit < 0 ? 'text-red-500' : 'text-emerald-500 bg-emerald-50/50 border border-emerald-100 px-2.5 py-1 rounded-lg'}`}>
                          {agent.totalNetProfit < 0 ? '-' : ''}${Math.abs(agent.totalNetProfit).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </td>
                      <td className="px-6 py-4.5 text-center">
                        <button
                          onClick={() => navigate(`/profit/${agent.agentId}`)}
                          className="w-7 h-7 mx-auto rounded-lg bg-slate-50 flex items-center justify-center text-slate-400 hover:bg-slate-900 hover:text-white transition-colors cursor-pointer"
                          title="View Agent ledger Details"
                        >
                          <ArrowRight size={12} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              
              {/* Grand Total Footer Card */}
              {!loading && agentSummaries.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-900 text-white font-bold border-t border-slate-800">
                    <td className="px-6 py-5 text-[10px] font-black uppercase tracking-widest text-slate-400">{isAdmin ? 'Grand Total' : 'My Total'}</td>
                    <td className="px-6 py-5 text-center font-black text-xs text-white">{grandTotalJobs} jobs</td>
                    <td className="px-6 py-5 text-right font-extrabold text-xs text-slate-300">${grandTotalPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td className="px-6 py-5 text-right font-extrabold text-xs text-slate-300">${grandTotalFreight.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td className="px-6 py-5 text-right">
                      <span className={`font-black text-sm px-2.5 py-1 rounded-lg ${grandTotalProfit < 0 ? 'text-red-400 bg-red-500/10' : 'text-emerald-400 bg-emerald-500/10'}`}>
                        {grandTotalProfit < 0 ? '-' : ''}${Math.abs(grandTotalProfit).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </td>
                    <td className="px-6 py-5"></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      </div>

      <AddAgentModal isOpen={isAddAgentOpen} onClose={() => setIsAddAgentOpen(false)} />
    </div>
  );
}
