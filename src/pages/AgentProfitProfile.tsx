import { useState, useEffect, Fragment } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { db, collection, query, where, onSnapshot, doc, deleteDoc } from '../lib/firebase';
import { 
  ArrowLeft, 
  Download, 
  Calendar as CalendarIcon, 
  DollarSign, 
  TrendingUp, 
  BarChart, 
  Pencil, 
  Trash2, 
  Plus, 
  Search, 
  Filter, 
  Award, 
  Percent, 
  TrendingDown, 
  ChevronRight,
  ChevronDown,
  Package,
  Truck,
  ExternalLink,
  Navigation,
  ArrowRight,
  MapPin,
  Sparkles,
  BookOpen,
  Target,
  Info
} from 'lucide-react';
import { toast } from '../lib/toast';
import { useRole } from '../contexts/RoleContext';
import { useAuth } from '../contexts/AuthContext';
import { isAgentProfileAllowed, getUserAgentId } from '../lib/userScope';
import AddProfitModal from '../components/profit/AddProfitModal';

interface ProfitEntry {
  id: string;
  agentId: string;
  agentName: string;
  date: string; // YYYY-MM-DD
  customerPrice: number;
  freightCost: number;
  netProfit: number;
  notes: string;
  jobRef?: string;
  trackingNumber?: string;
  trackingLink?: string;
  portalLink?: string;
  shipper?: string;
  shipperContact?: string;
  carrier?: string;
  carrierContact?: string;
  pickupAddress?: string;
  deliveryAddress?: string;
  status?: string;
  platform?: string;
  goodsDescription?: string;
  weight?: string;
}

export default function AgentProfitProfile() {
  const { agentId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const stateAgentName = location.state?.agentName;
  const { user } = useAuth();
  const { isAdmin, isITAdmin } = useRole();
  const canManage = isAdmin || isITAdmin;
  
  const [entries, setEntries] = useState<ProfitEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'all-time' | 'monthly'>('all-time');
  const [expandedMonth, setExpandedMonth] = useState<string | null>(null);
  
  const [editEntry, setEditEntry] = useState<ProfitEntry | undefined>();
  const [isModalOpen, setIsModalOpen] = useState(false);
  
  // Interactive filters
  const [searchTerm, setSearchTerm] = useState('');
  const [periodFilter, setPeriodFilter] = useState<'all' | '30d' | '3m' | '6m' | 'custom'>('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');

  // Route access restriction: non-admins can only view their own profile
  useEffect(() => {
    if (!agentId || !user) return;
    if (!isAdmin && !isAgentProfileAllowed(agentId, user, isAdmin)) {
      const myAgentId = getUserAgentId(user);
      toast.error('You can only view your own profit profile.');
      navigate(`/profit/${myAgentId}`, { replace: true });
    }
  }, [agentId, user, isAdmin, navigate]);

  useEffect(() => {
    if (!agentId) return;
    const q = query(collection(db, 'freight_jobs'));
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const data = snapshot.docs
        .filter(doc => {
          const d = doc.data();
          if (d.status === 'cancelled') return false;
          
          let resolvedAgentId = d.assignedToId;
          const agentNameStr = d.assignedTo || '';
          if (!resolvedAgentId || resolvedAgentId === 'unassigned') {
            const nameLower = agentNameStr.toLowerCase().trim();
            if (['carwyn', 'aldo', 'kristy', 'sam', 'natasha', 'foram', 'meshwa'].includes(nameLower)) {
              resolvedAgentId = nameLower;
            }
          }
          
          return resolvedAgentId === agentId || agentNameStr.toLowerCase().trim() === agentId.toLowerCase();
        })
        .map(doc => {
          const d = doc.data();
          const cxPrice = Number(d.customerPrice || 0);
          const frCost = Number(d.carrierCost || 0);
          
          let dateStr = new Date().toISOString().split('T')[0];
          if (d.bookedDate) {
            dateStr = typeof d.bookedDate === 'string' ? d.bookedDate.split('T')[0] : (d.bookedDate.toDate ? d.bookedDate.toDate().toISOString().split('T')[0] : dateStr);
          } else if (d.createdAt) {
            dateStr = typeof d.createdAt === 'string' ? d.createdAt.split('T')[0] : (d.createdAt.toDate ? d.createdAt.toDate().toISOString().split('T')[0] : dateStr);
          }

          return {
            id: doc.id,
            agentId: d.assignedToId || 'unassigned',
            agentName: d.assignedTo || 'Unassigned',
            date: dateStr,
            customerPrice: cxPrice,
            freightCost: frCost,
            netProfit: Number(d.profit || (cxPrice - frCost) || 0),
            notes: d.notes || (d.jobRef ? `Job Ref: ${d.jobRef} | ${d.shipper || ''}` : ''),
            jobRef: d.jobRef || `HF-${doc.id.slice(0, 8)}`,
            trackingNumber: d.trackingNumber || '',
            trackingLink: d.trackingLink || '',
            portalLink: d.portalLink || '',
            shipper: d.shipper || '',
            shipperContact: d.shipperContact || '',
            carrier: d.carrier || '',
            carrierContact: d.carrierContact || '',
            pickupAddress: d.pickupAddress || '',
            deliveryAddress: d.deliveryAddress || '',
            status: d.status || 'booked',
            platform: d.platform || 'B2B',
            goodsDescription: d.goodsDescription || '',
            weight: d.weight || '',
          };
        }) as ProfitEntry[];
      
      // Sort chronologically (newest first)
      data.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      
      setEntries(data);
      setLoading(false);
    });
    
    return () => unsubscribe();
  }, [agentId]);

  const agentName = entries.length > 0 ? entries[0].agentName : (stateAgentName || agentId || 'Agent');

  // KPIs Calculations
  const totalJobs = entries.length;
  const totalBilling = entries.reduce((sum, e) => sum + e.customerPrice, 0);
  const totalCost = entries.reduce((sum, e) => sum + e.freightCost, 0);
  const totalProfit = entries.reduce((sum, e) => sum + e.netProfit, 0);
  const avgProfit = totalJobs > 0 ? totalProfit / totalJobs : 0;
  const overallMargin = totalBilling > 0 ? (totalProfit / totalBilling) * 100 : 0;

  // Monthly Target (Standard SaaS progression)
  const monthlyGoal = 20000;

  // Monthly Trend (Current Month Profit)
  const currentMonthStr = new Date().toISOString().slice(0, 7); // YYYY-MM
  const currentMonthProfit = entries
    .filter(e => e.date.startsWith(currentMonthStr))
    .reduce((sum, e) => sum + e.netProfit, 0);
  const currentMonthProgress = Math.min((currentMonthProfit / monthlyGoal) * 100, 100);

  // Dynamic Performance Rating / Rank
  const rankColor = totalProfit >= 100000
    ? 'from-amber-500 to-orange-600 text-white ring-amber-500/30'
    : totalProfit >= 50000
      ? 'from-violet-500 to-indigo-600 text-white ring-violet-500/30'
      : totalProfit >= 15000
        ? 'from-emerald-500 to-teal-600 text-white ring-emerald-500/30'
        : totalProfit >= 5000
          ? 'from-blue-500 to-indigo-600 text-white ring-blue-500/30'
          : 'from-slate-500 to-slate-700 text-slate-100 ring-slate-500/20';
  const rankTier = 'Sales Representative';
  const rankTitle = 'Sales';

  // Filtered Entries
  const filteredEntries = entries.filter(e => {
    const matchesSearch = 
      e.notes.toLowerCase().includes(searchTerm.toLowerCase()) || 
      e.date.includes(searchTerm);
    
    let matchesPeriod = true;
    if (periodFilter !== 'all') {
      const entryDate = new Date(e.date + 'T12:00:00');
      const now = new Date();
      now.setHours(23, 59, 59, 999);
      
      if (periodFilter === '30d') {
        const cutoff = new Date(now);
        cutoff.setDate(now.getDate() - 30);
        matchesPeriod = entryDate >= cutoff && entryDate <= now;
      } else if (periodFilter === '3m') {
        const cutoff = new Date(now);
        cutoff.setMonth(now.getMonth() - 3);
        matchesPeriod = entryDate >= cutoff && entryDate <= now;
      } else if (periodFilter === '6m') {
        const cutoff = new Date(now);
        cutoff.setMonth(now.getMonth() - 6);
        matchesPeriod = entryDate >= cutoff && entryDate <= now;
      } else if (periodFilter === 'custom') {
        if (customStart) {
          const sDate = new Date(customStart + 'T00:00:00');
          if (entryDate < sDate) matchesPeriod = false;
        }
        if (customEnd && matchesPeriod) {
          const eDate = new Date(customEnd + 'T23:59:59');
          eDate.setHours(23, 59, 59, 999);
          if (entryDate > eDate) matchesPeriod = false;
        }
      }
    }
      
    return matchesSearch && matchesPeriod;
  });

  // Group by Month for Monthly View
  const monthlyData = entries.reduce((acc, entry) => {
    const month = entry.date.slice(0, 7); // YYYY-MM
    if (!acc[month]) {
      acc[month] = { month, jobs: 0, profit: 0, price: 0, cost: 0, entries: [] };
    }
    acc[month].jobs += 1;
    acc[month].profit += entry.netProfit;
    acc[month].price += entry.customerPrice;
    acc[month].cost += entry.freightCost;
    acc[month].entries.push(entry);
    return acc;
  }, {} as Record<string, { month: string, jobs: number, profit: number, price: number, cost: number, entries: ProfitEntry[] }>);
  
  const monthlyList = Object.values(monthlyData).sort((a, b) => b.month.localeCompare(a.month));

  const handleExportCSV = () => {
    try {
      let csvContent = "data:text/csv;charset=utf-8,";
      
      if (viewMode === 'all-time') {
        csvContent += "Date,Agent,Customer Price,Freight Cost,Net Profit,Notes\n";
        entries.forEach(e => {
          const row = [
            e.date,
            `"${e.agentName}"`,
            e.customerPrice,
            e.freightCost,
            e.netProfit,
            `"${e.notes.replace(/"/g, '""')}"`
          ].join(",");
          csvContent += row + "\n";
        });
      } else {
        csvContent += "Month,Total Jobs,Total Customer Price,Total Freight Cost,Total Net Profit\n";
        monthlyList.forEach(m => {
          const row = [m.month, m.jobs, m.price, m.cost, m.profit].join(",");
          csvContent += row + "\n";
        });
      }

      const encodedUri = encodeURI(csvContent);
      const link = document.createElement("a");
      link.setAttribute("href", encodedUri);
      link.setAttribute("download", `${agentName.replace(/\s+/g, '_')}_profit_${viewMode}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
      toast.success('Export downloaded successfully');
    } catch (err) {
      console.error(err);
      toast.error('Failed to export data');
    }
  };

  const handleDelete = async (id: string) => {
    if (!canManage) {
      toast.error('Only administrators have permission to delete profit entries');
      return;
    }
    if (!window.confirm('Are you sure you want to delete this profit entry?')) return;
    try {
      await deleteDoc(doc(db, 'profit_ledger', id));
      toast.success('Entry deleted successfully');
    } catch (err) {
      console.error(err);
      toast.error('Failed to delete entry');
    }
  };

  const handleEdit = (entry: ProfitEntry) => {
    if (!canManage) {
      toast.error('Only administrators have permission to edit profit entries');
      return;
    }
    setEditEntry(entry);
    setIsModalOpen(true);
  };

  // Sparkline Generator for All-Time Profit
  const renderSparkline = () => {
    const sparkData = [...entries].reverse().slice(-12).map(e => e.netProfit);
    if (sparkData.length < 2) return null;
    
    const max = Math.max(...sparkData);
    const min = Math.min(...sparkData);
    const range = max - min || 1;
    const height = 40;
    const width = 160;
    
    const points = sparkData.map((val, idx) => {
      const x = (idx / (sparkData.length - 1)) * width;
      const y = height - 4 - ((val - min) / range) * (height - 8);
      return `${x},${y}`;
    });
    
    const path = `M ${points.join(' L ')}`;
    const area = `${path} L ${width},${height} L 0,${height} Z`;

    return (
      <svg className="w-32 h-10 overflow-visible" viewBox={`0 0 ${width} ${height}`}>
        <defs>
          <linearGradient id="sparklineGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22c55e" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#22c55e" stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#sparklineGrad)" />
        <path d={path} fill="none" stroke="#22c55e" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={points[points.length - 1].split(',')[0]} cy={points[points.length - 1].split(',')[1]} r="3" fill="#15803d" stroke="#ffffff" strokeWidth="1" />
      </svg>
    );
  };

  // Mini Bar Chart Generator for Avg Profit
  const renderBarChart = () => {
    const barData = [...entries].reverse().slice(-7).map(e => e.netProfit);
    if (barData.length === 0) return null;

    const max = Math.max(...barData);
    const min = Math.min(0, ...barData);
    const range = max - min || 1;
    const height = 32;

    return (
      <div className="flex items-end gap-1.5 h-10">
        {barData.map((val, idx) => {
          const pct = Math.max(5, ((val - min) / range) * 100);
          return (
            <div 
              key={idx} 
              className="w-2.5 rounded-t bg-blue-500/20 hover:bg-blue-600 transition-colors group/bar relative"
              style={{ height: `${pct}%` }}
            >
              <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 hidden group-hover/bar:block bg-slate-900 text-white text-[10px] px-1.5 py-0.5 rounded shadow whitespace-nowrap z-20">
                ${val.toFixed(0)}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-12 px-4 sm:px-6 lg:px-8 mt-6">
      
      {/* Premium Agent Profile Banner */}
      <div className="bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 rounded-3xl p-6 md:p-8 text-white border border-slate-800 shadow-2xl shadow-indigo-900/20 relative overflow-hidden fade-up">
        {/* Decorative Glowing Elements */}
        <div className="absolute top-0 right-1/4 w-96 h-96 bg-brand/15 rounded-full blur-[100px] pointer-events-none mix-blend-screen" />
        <div className="absolute -bottom-20 right-10 w-80 h-80 bg-indigo-500/20 rounded-full blur-[80px] pointer-events-none mix-blend-screen" />
        <div className="absolute top-1/2 left-0 w-64 h-64 bg-blue-500/10 rounded-full blur-[80px] pointer-events-none -translate-y-1/2 mix-blend-screen" />

        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 relative z-10">
          <div className="flex items-center gap-5">
            {/* Nav Back Button */}
            <button 
              onClick={() => navigate('/profit')}
              className="w-12 h-12 bg-white/10 backdrop-blur border border-white/10 rounded-2xl flex items-center justify-center text-white/80 hover:bg-white/20 hover:text-white transition-all shadow-md active:scale-95 cursor-pointer group"
            >
              <ArrowLeft size={20} className="group-hover:-translate-x-0.5 transition-transform" />
            </button>

            {/* Avatar & Identifiers */}
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-orange-500 to-amber-400 p-0.5 ring-4 ring-orange-500/20 flex items-center justify-center shadow-lg">
                <div className="w-full h-full bg-slate-900 rounded-[14px] flex items-center justify-center font-black text-2xl text-orange-500">
                  {agentName.charAt(0)}
                </div>
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-2xl md:text-3xl font-black tracking-tight">{agentName}</h1>
                  <span className={`px-3 py-1 rounded-full text-xs font-black bg-gradient-to-r ${rankColor} border border-white/10 shadow-sm flex items-center gap-1.5`}>
                    <Award size={12} />
                    {rankTier}
                  </span>
                </div>
                <p className="text-indigo-200/70 text-sm font-medium mt-1 flex items-center gap-1">
                  <Sparkles size={14} className="text-amber-400" />
                  {rankTitle} • Hume Freight Platform Partner
                </p>
              </div>
            </div>
          </div>

          {/* Quick Metrics Header */}
          <div className="flex gap-4 md:gap-8 bg-white/5 backdrop-blur-md border border-white/10 p-4 rounded-2xl w-full md:w-auto justify-around">
            <div className="text-center md:text-left">
              <p className="text-xs text-indigo-200/60 uppercase font-black tracking-wider flex items-center justify-center md:justify-start gap-1">
                <Percent size={12} className="text-indigo-400" /> Margin Yield
              </p>
              <p className="text-lg font-black text-white mt-1">{overallMargin.toFixed(1)}%</p>
            </div>
            <div className="h-8 w-px bg-white/10 self-center" />
            <div className="text-center md:text-left">
              <p className="text-xs text-indigo-200/60 uppercase font-black tracking-wider flex items-center justify-center md:justify-start gap-1">
                <BarChart size={12} className="text-indigo-400" /> Load Volume
              </p>
              <p className="text-lg font-black text-white mt-1">{totalJobs} Legs</p>
            </div>
          </div>
        </div>
      </div>

      {/* Dynamic Action Bar */}
      <div className="flex flex-col md:flex-row justify-between items-stretch md:items-center gap-4 bg-white/70 backdrop-blur-md p-3 md:p-4 rounded-2xl border border-white/50 shadow-sm fade-up ring-1 ring-slate-900/5">
        {/* Tabs Control */}
        <div className="flex bg-slate-100 p-1 rounded-xl self-start w-full md:w-auto shadow-inner">
          <button
            onClick={() => setViewMode('all-time')}
            className={`flex-1 md:flex-initial px-6 py-2 text-sm font-black rounded-lg transition-all cursor-pointer ${
              viewMode === 'all-time' 
                ? 'bg-white text-orange-600 shadow-sm' 
                : 'text-gray-500 hover:text-gray-900'
            }`}
          >
            All-Time Ledger
          </button>
          <button
            onClick={() => setViewMode('monthly')}
            className={`flex-1 md:flex-initial px-6 py-2 text-sm font-black rounded-lg transition-all cursor-pointer ${
              viewMode === 'monthly' 
                ? 'bg-white text-orange-600 shadow-sm' 
                : 'text-gray-500 hover:text-gray-900'
            }`}
          >
            Monthly Performance
          </button>
        </div>

        {/* Global Controls */}
        <div className="flex items-center gap-3 flex-wrap">
          <button
            onClick={handleExportCSV}
            disabled={entries.length === 0}
            className="flex-1 md:flex-initial flex items-center justify-center gap-2 bg-slate-50 border border-slate-200 text-slate-700 px-5 py-2.5 rounded-xl font-bold hover:bg-slate-100 hover:border-slate-300 transition-all shadow-sm active:scale-95 disabled:opacity-50 disabled:pointer-events-none cursor-pointer"
          >
            <Download size={18} />
            Export CSV
          </button>

          {canManage && (
            <button
              onClick={() => { setEditEntry(undefined); setIsModalOpen(true); }}
              className="flex-1 md:flex-initial flex items-center justify-center gap-2 bg-gradient-to-r from-emerald-500 to-teal-600 text-white px-6 py-2.5 rounded-xl font-black hover:from-emerald-600 hover:to-teal-700 transition-all shadow-md shadow-emerald-500/20 active:scale-97 cursor-pointer"
            >
              <Plus size={18} />
              Record Profit
            </button>
          )}
        </div>
      </div>

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 fade-up">
        {/* KPI 1: All-Time Net Profit */}
        <div className="bg-gradient-to-br from-white to-slate-50 rounded-2xl border border-slate-200 p-6 shadow-sm relative overflow-hidden group hover:shadow-md hover:border-green-200 transition-all">
          <div className="absolute top-0 right-0 w-32 h-32 bg-green-500/5 rounded-full blur-2xl -mr-10 -mt-10 pointer-events-none transition-all group-hover:bg-green-500/10" />
          <div className="flex justify-between items-start relative z-10">
            <div>
              <p className="text-xs font-black text-gray-500 uppercase tracking-wider mb-1">Cumulative Net Profit</p>
              <h3 className={`text-3xl font-black tracking-tight ${totalProfit < 0 ? 'text-red-600' : 'text-slate-900'}`}>
                {totalProfit < 0 ? '-' : ''}${Math.abs(totalProfit).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </h3>
            </div>
            <div className="w-10 h-10 rounded-xl bg-green-50 text-green-600 flex items-center justify-center">
              <DollarSign size={20} />
            </div>
          </div>
          
          {/* Sparkline Indicator */}
          <div className="mt-6 flex items-center justify-between gap-4">
            <div className="text-xs text-gray-500 font-medium">
              Across <span className="font-bold text-slate-700">{totalJobs}</span> total jobs
              <p className="text-[10px] text-gray-400 mt-0.5">Historical trajectory</p>
            </div>
            {renderSparkline()}
          </div>
        </div>
        
        {/* KPI 2: Average Profit per Job */}
        <div className="bg-gradient-to-br from-white to-slate-50 rounded-2xl border border-slate-200 p-6 shadow-sm relative overflow-hidden group hover:shadow-md hover:border-blue-200 transition-all">
          <div className="absolute top-0 right-0 w-32 h-32 bg-blue-500/5 rounded-full blur-2xl -mr-10 -mt-10 pointer-events-none transition-all group-hover:bg-blue-500/10" />
          <div className="flex justify-between items-start relative z-10">
            <div>
              <p className="text-xs font-black text-gray-500 uppercase tracking-wider mb-1">Avg Profit per Leg</p>
              <h3 className={`text-3xl font-black tracking-tight ${avgProfit < 0 ? 'text-red-600' : 'text-slate-900'}`}>
                {avgProfit < 0 ? '-' : ''}${Math.abs(avgProfit).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </h3>
            </div>
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <BarChart size={20} />
            </div>
          </div>

          {/* Mini Bar Chart */}
          <div className="mt-6 flex items-center justify-between gap-4">
            <div className="text-xs text-gray-500 font-medium">
              Average margin yield
              <p className="text-[10px] text-gray-400 mt-0.5">Last 7 shipments</p>
            </div>
            {renderBarChart()}
          </div>
        </div>

        {/* KPI 3: Current Month Tracker */}
        <div className="bg-gradient-to-br from-white to-slate-50 rounded-2xl border border-slate-200 p-6 shadow-sm relative overflow-hidden group hover:shadow-md hover:border-orange-200 transition-all">
          <div className="absolute top-0 right-0 w-32 h-32 bg-orange-500/5 rounded-full blur-2xl -mr-10 -mt-10 pointer-events-none transition-all group-hover:bg-orange-500/10" />
          <div className="flex justify-between items-start relative z-10">
            <div>
              <p className="text-xs font-black text-gray-500 uppercase tracking-wider mb-1">Current Month Profit</p>
              <h3 className={`text-3xl font-black tracking-tight ${currentMonthProfit < 0 ? 'text-red-600' : 'text-emerald-600'} flex items-center gap-1.5`}>
                {currentMonthProfit < 0 ? '-' : ''}${Math.abs(currentMonthProfit).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                {currentMonthProfit > 0 && (
                  <span className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                )}
              </h3>
            </div>
            <div className="w-10 h-10 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center">
              <TrendingUp size={20} />
            </div>
          </div>

          {/* Target Progress Bar */}
          <div className="mt-6">
            <div className="flex justify-between items-center text-[10px] text-gray-500 font-black mb-1.5 uppercase">
              <span>Goal Progress (${(monthlyGoal/1000).toFixed(0)}k Target)</span>
              <span className="text-orange-600">{currentMonthProgress.toFixed(0)}%</span>
            </div>
            <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
              <div 
                className="bg-gradient-to-r from-orange-500 to-amber-500 h-full rounded-full transition-all duration-500 shadow-sm"
                style={{ width: `${currentMonthProgress}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xl shadow-slate-200/50 overflow-hidden fade-up ring-1 ring-slate-900/5">
        
        {/* Interactive Filtering Toolbar (Only shown in All-Time View) */}
        {viewMode === 'all-time' && (
          <div className="p-4 sm:p-5 border-b border-slate-100 bg-slate-50/50 flex flex-col md:flex-row gap-4 justify-between items-stretch">
            {/* Search Input */}
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input 
                type="text"
                placeholder="Search notes, tags, dates..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2 text-sm border border-gray-200 rounded-xl bg-white focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/20 transition-all font-medium"
              />
            </div>            {/* Quick Date Category Filter */}
            <div className="flex flex-col md:flex-row md:items-center gap-2 overflow-x-auto pb-1 md:pb-0 scrollbar-none w-full md:w-auto">
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-500 font-black uppercase tracking-wider flex items-center gap-1.5 mr-1 shrink-0">
                  <Filter size={12} /> Period:
                </span>
                <button 
                  onClick={() => setPeriodFilter('all')}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all shrink-0 cursor-pointer ${
                    periodFilter === 'all' 
                      ? 'bg-slate-900 text-white shadow-sm' 
                      : 'bg-white border border-gray-200 text-gray-600 hover:bg-slate-50'
                  }`}
                >
                  All
                </button>
                <button 
                  onClick={() => setPeriodFilter('30d')}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all shrink-0 cursor-pointer ${
                    periodFilter === '30d' 
                      ? 'bg-indigo-600 text-white shadow-sm' 
                      : 'bg-white border border-gray-200 text-gray-600 hover:bg-slate-50'
                  }`}
                >
                  Last 30 Days
                </button>
                <button 
                  onClick={() => setPeriodFilter('3m')}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all shrink-0 cursor-pointer ${
                    periodFilter === '3m' 
                      ? 'bg-indigo-600 text-white shadow-sm' 
                      : 'bg-white border border-gray-200 text-gray-600 hover:bg-slate-50'
                  }`}
                >
                  3 Months
                </button>
                <button 
                  onClick={() => setPeriodFilter('6m')}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all shrink-0 cursor-pointer ${
                    periodFilter === '6m' 
                      ? 'bg-indigo-600 text-white shadow-sm' 
                      : 'bg-white border border-gray-200 text-gray-600 hover:bg-slate-50'
                  }`}
                >
                  6 Months
                </button>
                <button 
                  onClick={() => setPeriodFilter('custom')}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all shrink-0 cursor-pointer ${
                    periodFilter === 'custom' 
                      ? 'bg-indigo-600 text-white shadow-sm' 
                      : 'bg-white border border-gray-200 text-gray-600 hover:bg-slate-50'
                  }`}
                >
                  Custom
                </button>
              </div>
              
              {periodFilter === 'custom' && (
                <div className="flex items-center gap-2 mt-2 md:mt-0 animate-in fade-in slide-in-from-left-4 duration-200">
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="px-2 py-1 text-xs border border-gray-200 rounded-lg bg-white focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/20 text-gray-700"
                  />
                  <span className="text-gray-400 text-xs">to</span>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="px-2 py-1 text-xs border border-gray-200 rounded-lg bg-white focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/20 text-gray-700"
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* Data Table */}
        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left text-sm text-gray-700">
            <thead className="text-[11px] uppercase bg-slate-55 text-slate-500 font-black tracking-wider border-b border-gray-100 sticky top-0 z-10 bg-slate-50/90 backdrop-blur-md">
              {viewMode === 'all-time' ? (
                <tr>
                  <th className="px-6 py-4">Transaction Date</th>
                  <th className="px-6 py-4 text-right">Customer Billings</th>
                  <th className="px-6 py-4 text-right">Freight Operating Costs</th>
                  <th className="px-6 py-4 text-right">Net Sales Profit</th>
                  <th className="px-6 py-4">Notes & Details</th>
                  <th className="px-6 py-4 text-center">Actions</th>
                </tr>
              ) : (
                <tr>
                  <th className="px-6 py-4">Ledger Month</th>
                  <th className="px-6 py-4 text-center">Total Jobs</th>
                  <th className="px-6 py-4 text-right">Total Billings</th>
                  <th className="px-6 py-4 text-right">Total Cost</th>
                  <th className="px-6 py-4 text-right">Net Profit</th>
                </tr>
              )}
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={viewMode === 'all-time' ? 6 : 5} className="px-6 py-16 text-center text-gray-500 font-medium">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <div className="w-6 h-6 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
                      <span>Loading records...</span>
                    </div>
                  </td>
                </tr>
              ) : (viewMode === 'all-time' ? filteredEntries : monthlyList).length === 0 ? (
                <tr>
                  <td colSpan={viewMode === 'all-time' ? 6 : 5} className="px-6 py-20 text-center text-gray-400 font-medium">
                    <div className="max-w-sm mx-auto flex flex-col items-center justify-center gap-3">
                      <BookOpen size={40} className="text-gray-300" />
                      <div>
                        <h4 className="text-slate-800 font-bold text-base">No entries found</h4>
                        <p className="text-xs text-gray-400 mt-1">Try clearing your filters or recording a new profit entry.</p>
                      </div>
                    </div>
                  </td>
                </tr>
              ) : viewMode === 'all-time' ? (
                filteredEntries.map(entry => {
                  const isHighProfit = entry.netProfit >= 1000;
                  const isLoss = entry.netProfit < 0;
                  const badgeClass = entry.netProfit >= 1000
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                    : entry.netProfit < 0
                      ? 'bg-red-50 text-red-700 border border-red-100'
                      : 'bg-slate-50 text-slate-700 border border-slate-100';

                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/50 transition-colors group">
                      {/* Date */}
                      <td className="px-6 py-4 font-bold text-slate-800">
                        <div className="flex items-center gap-2">
                          <CalendarIcon size={14} className="text-slate-400" />
                          {new Date(entry.date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                        </div>
                      </td>

                      {/* Customer Price */}
                      <td className="px-6 py-4 text-right font-medium text-slate-900">
                        ${entry.customerPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>

                      {/* Freight Cost */}
                      <td className="px-6 py-4 text-right text-gray-500 font-medium">
                        ${entry.freightCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>

                      {/* Net Profit */}
                      <td className="px-6 py-4 text-right">
                        <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black ${badgeClass}`}>
                          {isLoss ? <TrendingDown size={12} /> : <TrendingUp size={12} />}
                          {entry.netProfit < 0 ? '-' : ''}${Math.abs(entry.netProfit).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </td>

                      {/* Notes & Details */}
                      <td className="px-6 py-4 max-w-xs">
                        <p className="text-xs text-gray-500 font-medium truncate" title={entry.notes || 'No description'}>
                          {entry.notes || '—'}
                        </p>
                      </td>

                      {/* Actions */}
                      <td className="px-6 py-4 text-center">
                        {canManage ? (
                          <div className="flex items-center justify-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button 
                              onClick={() => handleEdit(entry)} 
                              className="p-1.5 text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                              title="Edit entry"
                            >
                              <Pencil size={15} />
                            </button>
                            <button 
                              onClick={() => handleDelete(entry.id)} 
                              className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                              title="Delete entry"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-300 text-xs">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                monthlyList.map(m => {
                  const isExpanded = expandedMonth === m.month;
                  const monthMargin = m.price > 0 ? (m.profit / m.price) * 100 : 0;
                  return (
                    <Fragment key={m.month}>
                      <tr 
                        onClick={() => setExpandedMonth(isExpanded ? null : m.month)}
                        className={`transition-colors cursor-pointer group select-none border-b border-slate-100 ${
                          isExpanded ? 'bg-orange-50/60 hover:bg-orange-50/80' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="px-6 py-4.5 font-black text-slate-800">
                          <div className="flex items-center gap-2.5">
                            <span className={`p-1 rounded-lg transition-colors ${
                              isExpanded ? 'bg-orange-500 text-white' : 'text-slate-400 group-hover:text-orange-600 group-hover:bg-orange-50'
                            }`}>
                              {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                            </span>
                            <CalendarIcon size={14} className="text-indigo-500" />
                            <span className="text-slate-900 group-hover:text-orange-600 transition-colors">
                              {new Date(m.month + '-02').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                            </span>
                            <span className="text-[10px] text-slate-400 font-medium group-hover:text-slate-500 hidden sm:inline">
                              {isExpanded ? '(click to collapse)' : '(click to view legs)'}
                            </span>
                          </div>
                        </td>
                        <td className="px-6 py-4.5 text-center">
                          <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black border transition-all shadow-xs ${
                            isExpanded 
                              ? 'bg-orange-500 text-white border-orange-600 shadow-sm' 
                              : 'bg-indigo-50 text-indigo-700 border-indigo-100 group-hover:bg-indigo-100 group-hover:border-indigo-200'
                          }`}>
                            <Truck size={12} />
                            {m.jobs} Legs
                            {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                          </span>
                        </td>
                        <td className="px-6 py-4.5 text-right font-semibold text-slate-900">
                          ${m.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-6 py-4.5 text-right text-gray-500 font-medium">
                          ${m.cost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-6 py-4.5 text-right">
                          <span className={`inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-black ${
                            m.profit < 0 
                              ? 'bg-red-50 text-red-700 border border-red-100' 
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                          }`}>
                            {m.profit < 0 ? <TrendingDown size={12} /> : <TrendingUp size={12} />}
                            {m.profit < 0 ? '-' : ''}${Math.abs(m.profit).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </td>
                      </tr>

                      {/* Expanded Legs Subtable */}
                      {isExpanded && (
                        <tr className="bg-slate-50/90 border-b-2 border-orange-200/60 shadow-inner">
                          <td colSpan={5} className="p-3 sm:p-5">
                            <div className="space-y-3">
                              {/* Monthly Summary Bar */}
                              <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-xs">
                                <div className="flex items-center gap-3">
                                  <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white flex items-center justify-center shadow-sm">
                                    <Package size={20} />
                                  </div>
                                  <div>
                                    <h4 className="font-black text-slate-900 text-sm sm:text-base flex items-center gap-2">
                                      {new Date(m.month + '-02').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                                      <span className="text-xs font-bold text-orange-600 bg-orange-50 px-2 py-0.5 rounded-full border border-orange-100">
                                        {m.jobs} Legs
                                      </span>
                                    </h4>
                                    <p className="text-[11px] text-slate-400 font-medium">
                                      Showing all individual freight legs and margins for this month
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 flex-wrap">
                                  <div className="flex items-center gap-1.5 px-3 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700">
                                    <span className="text-slate-400 text-[10px] uppercase">Margin:</span>
                                    <span className={monthMargin >= 20 ? 'text-emerald-600' : 'text-slate-800'}>{monthMargin.toFixed(1)}%</span>
                                  </div>
                                  <div className="flex items-center gap-1.5 px-3 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700">
                                    <span className="text-slate-400 text-[10px] uppercase">Avg/Leg:</span>
                                    <span>${m.jobs > 0 ? (m.profit / m.jobs).toFixed(2) : '0.00'}</span>
                                  </div>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const [year, monthNum] = m.month.split('-');
                                      const lastDay = new Date(Number(year), Number(monthNum), 0).getDate();
                                      setCustomStart(`${m.month}-01`);
                                      setCustomEnd(`${m.month}-${String(lastDay).padStart(2, '0')}`);
                                      setPeriodFilter('custom');
                                      setViewMode('all-time');
                                    }}
                                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition-all shadow-xs active:scale-95 cursor-pointer ml-1"
                                    title="Open and filter All-Time Ledger to this month"
                                  >
                                    <span>Open in All-Time Ledger</span>
                                    <ArrowRight size={13} />
                                  </button>
                                </div>
                              </div>

                              {/* Legs Table */}
                              <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                                <div className="overflow-x-auto">
                                  <table className="w-full text-left text-xs">
                                    <thead className="bg-slate-50/90 text-[10px] font-black uppercase text-slate-400 border-b border-slate-100 tracking-wider">
                                      <tr>
                                        <th className="px-4 py-3">Date</th>
                                        <th className="px-4 py-3">Job Ref</th>
                                        <th className="px-4 py-3">Customer / Shipper</th>
                                        <th className="px-4 py-3">Carrier & Tracking</th>
                                        <th className="px-4 py-3">Route</th>
                                        <th className="px-4 py-3 text-center">Status</th>
                                        <th className="px-4 py-3 text-right">Billings</th>
                                        <th className="px-4 py-3 text-right">Cost</th>
                                        <th className="px-4 py-3 text-right">Net Profit</th>
                                        <th className="px-4 py-3 text-center">Action</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {m.entries.map((leg) => {
                                        const isLegLoss = leg.netProfit < 0;
                                        const legStatus = (leg.status || 'booked').toLowerCase();
                                        const statusColor = 
                                          legStatus === 'delivered' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                                          legStatus === 'in_transit' ? 'bg-violet-50 text-violet-700 border-violet-200' :
                                          legStatus === 'booked' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                                          legStatus === 'pending' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                                          legStatus === 'cancelled' ? 'bg-slate-100 text-slate-600 border-slate-200' :
                                          'bg-red-50 text-red-700 border-red-200';

                                        return (
                                          <tr key={leg.id} className="hover:bg-slate-50/80 transition-colors">
                                            {/* Date */}
                                            <td className="px-4 py-3 font-semibold text-slate-700 whitespace-nowrap">
                                              {new Date(leg.date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                                            </td>

                                            {/* Job Ref */}
                                            <td className="px-4 py-3 font-mono font-bold text-indigo-600 whitespace-nowrap">
                                              <button
                                                onClick={() => navigate(`/jobs?jobId=${leg.id}&search=${encodeURIComponent(leg.jobRef || '')}`)}
                                                className="hover:underline flex items-center gap-1 text-left cursor-pointer"
                                                title="Open Job in Freight Jobs"
                                              >
                                                {leg.jobRef || `HF-${leg.id.slice(0, 8)}`}
                                                <ExternalLink size={11} className="text-slate-400" />
                                              </button>
                                            </td>

                                            {/* Shipper */}
                                            <td className="px-4 py-3 max-w-[160px]">
                                              <p className="font-bold text-slate-800 truncate" title={leg.shipper || 'Unknown'}>
                                                {leg.shipper || '—'}
                                              </p>
                                              {leg.shipperContact && (
                                                <p className="text-[10px] text-slate-400 truncate">{leg.shipperContact}</p>
                                              )}
                                            </td>

                                            {/* Carrier & Tracking */}
                                            <td className="px-4 py-3 max-w-[180px]">
                                              <div className="flex flex-col gap-0.5">
                                                <span className="font-bold text-slate-700 uppercase text-[11px] truncate">
                                                  {leg.carrier || '—'}
                                                </span>
                                                {leg.trackingNumber ? (
                                                  <div className="flex items-center gap-1">
                                                    {leg.trackingLink ? (
                                                      <a
                                                        href={leg.trackingLink}
                                                        target="_blank"
                                                        rel="noreferrer"
                                                        onClick={e => e.stopPropagation()}
                                                        className="font-mono text-[10px] font-bold text-emerald-600 hover:underline flex items-center gap-1"
                                                        title="Track shipment"
                                                      >
                                                        <Navigation size={9} />
                                                        {leg.trackingNumber}
                                                      </a>
                                                    ) : (
                                                      <span className="font-mono text-[10px] text-slate-500">
                                                        {leg.trackingNumber}
                                                      </span>
                                                    )}
                                                  </div>
                                                ) : (
                                                  <span className="text-[10px] text-slate-400">No tracking #</span>
                                                )}
                                              </div>
                                            </td>

                                            {/* Route */}
                                            <td className="px-4 py-3 max-w-[180px]">
                                              <div className="flex items-center gap-1 text-[11px] text-slate-600 truncate">
                                                <span className="truncate max-w-[80px]" title={leg.pickupAddress}>
                                                  {leg.pickupAddress?.split(',')[0] || 'Origin'}
                                                </span>
                                                <ArrowRight size={11} className="text-slate-400 shrink-0" />
                                                <span className="truncate max-w-[80px]" title={leg.deliveryAddress}>
                                                  {leg.deliveryAddress?.split(',')[0] || 'Dest'}
                                                </span>
                                              </div>
                                            </td>

                                            {/* Status */}
                                            <td className="px-4 py-3 text-center whitespace-nowrap">
                                              <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase tracking-wide ${statusColor}`}>
                                                {leg.status || 'booked'}
                                              </span>
                                            </td>

                                            {/* Billings */}
                                            <td className="px-4 py-3 text-right font-medium text-slate-900 whitespace-nowrap">
                                              ${leg.customerPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </td>

                                            {/* Cost */}
                                            <td className="px-4 py-3 text-right text-slate-500 font-medium whitespace-nowrap">
                                              ${leg.freightCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </td>

                                            {/* Net Profit */}
                                            <td className="px-4 py-3 text-right whitespace-nowrap">
                                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-black ${
                                                isLegLoss ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'
                                              }`}>
                                                {isLegLoss ? '-' : ''}${Math.abs(leg.netProfit).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                              </span>
                                            </td>

                                            {/* Action */}
                                            <td className="px-4 py-3 text-center whitespace-nowrap">
                                              <button
                                                onClick={() => navigate(`/jobs?jobId=${leg.id}&search=${encodeURIComponent(leg.jobRef || '')}`)}
                                                className="px-2.5 py-1 bg-slate-100 hover:bg-orange-500 hover:text-white text-slate-700 text-[11px] font-bold rounded-lg transition-colors cursor-pointer"
                                                title="View and manage job"
                                              >
                                                View
                                              </button>
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>

            {/* Grand Total Footer */}
            {!loading && entries.length > 0 && (
              <tfoot className="bg-slate-900 text-white font-bold sticky bottom-0 z-10 shadow-[0_-4px_12px_rgba(0,0,0,0.05)]">
                <tr>
                  <td className="px-6 py-5 uppercase text-[10px] tracking-wider font-black text-indigo-300">Grand Total (All-Time)</td>
                  
                  {viewMode === 'all-time' ? (
                    <>
                      <td className="px-6 py-5 text-right text-base font-black">
                        ${totalBilling.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-6 py-5 text-right text-gray-400 font-medium">
                        ${totalCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className={`px-6 py-5 text-right text-base font-black ${totalProfit < 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                        {totalProfit < 0 ? '-' : ''}${Math.abs(totalProfit).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td colSpan={2} className="px-6 py-5"></td>
                    </>
                  ) : (
                    <>
                      <td className="px-6 py-5 text-center text-indigo-300">
                        {totalJobs} Jobs
                      </td>
                      <td className="px-6 py-5 text-right text-base font-black">
                        ${totalBilling.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-6 py-5 text-right text-gray-400 font-medium">
                        ${totalCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className={`px-6 py-5 text-right text-base font-black ${totalProfit < 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                        {totalProfit < 0 ? '-' : ''}${Math.abs(totalProfit).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </>
                  )}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
      
      <AddProfitModal 
        isOpen={isModalOpen} 
        onClose={() => { setIsModalOpen(false); setEditEntry(undefined); }} 
        editEntry={editEntry} 
        fixedAgentId={agentId}
        fixedAgentName={agentName}
      />
    </div>
  );
}
