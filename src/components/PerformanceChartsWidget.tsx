import React, { useEffect, useState, useMemo } from 'react';
import { db, collection, query, onSnapshot } from '../lib/firebase';
import { orderBy } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { isJobAssignedToUser } from '../lib/userScope';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer,
  PieChart, Pie, Cell, BarChart, Bar, Legend, Sector
} from 'recharts';
import { TrendingUp, PieChart as PieChartIcon, BarChart2 } from 'lucide-react';
import AnimatedNumber from './AnimatedNumber';

const STATUS_COLORS: Record<string, string> = {
  pending:    '#f59e0b',
  booked:     '#3b82f6',
  in_transit: '#8b5cf6',
  delivered:  '#10b981',
  escalated:  '#ef4444',
  cancelled:  '#94a3b8',
};

const STATUS_LABELS: Record<string, string> = {
  pending:    'Pending',
  booked:     'Booked',
  in_transit: 'In Transit',
  delivered:  'Delivered',
  escalated:  'Escalated',
  cancelled:  'Cancelled',
};

const STATUSES = ['pending', 'booked', 'in_transit', 'delivered', 'escalated', 'cancelled'];

function safeDate(val: any): string {
  if (!val) return '';
  if (typeof val === 'string') return val.split('T')[0];
  if (val?.toDate) return val.toDate().toISOString().split('T')[0];
  if (val?.seconds) return new Date(val.seconds * 1000).toISOString().split('T')[0];
  return '';
}

const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="chart-tooltip bg-slate-900 text-white text-xs font-bold px-3 py-2 rounded-lg shadow-xl border border-slate-700">
        <p className="text-slate-400 mb-1">{label}</p>
        <p className="text-emerald-400 text-sm">
          {`$${Number(payload[0].value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        </p>
      </div>
    );
  }
  return null;
};

const CustomPieTooltip = ({ active, payload }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="chart-tooltip bg-slate-900 text-white text-xs font-bold px-3 py-2 rounded-lg shadow-xl border border-slate-700 flex items-center gap-2">
        <div className="w-2 h-2 rounded-full" style={{ backgroundColor: payload[0].payload.color }} />
        <span>{payload[0].name}: {payload[0].value} jobs</span>
      </div>
    );
  }
  return null;
};

const CustomBarTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="chart-tooltip bg-slate-900 text-white text-xs font-bold px-3 py-2 rounded-lg shadow-xl border border-slate-700">
        <p className="text-slate-400 mb-1">{label}</p>
        {payload.map((p: any) => (
          <p key={p.dataKey} style={{ color: p.color }}>
            {p.name}: {`$${Number(p.value).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`}
          </p>
        ))}
      </div>
    );
  }
  return null;
};

// Enlarged, glowing segment shown when hovering the donut or its legend
const renderDonutActiveShape = (props: any) => {
  const { cx, cy, innerRadius, outerRadius, startAngle, endAngle, fill } = props;
  return (
    <Sector
      cx={cx}
      cy={cy}
      innerRadius={innerRadius}
      outerRadius={outerRadius + 7}
      startAngle={startAngle}
      endAngle={endAngle}
      cornerRadius={6}
      fill={fill}
      style={{ filter: 'drop-shadow(0 6px 14px rgba(0,0,0,0.20))', transition: 'all 0.25s ease', cursor: 'pointer' }}
    />
  );
};

export default function PerformanceChartsWidget() {
  const { user } = useAuth();
  const { isAdmin } = useRole();
  const [jobs, setJobs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [timeRange, setTimeRange] = useState<'7d' | '30d' | '1y'>('30d');
  const [activeDonutIndex, setActiveDonutIndex] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'freight_jobs'), orderBy('createdAt', 'desc'));

    const unsub = onSnapshot(q, (snap: any) => {
      const fetched = snap.docs
        .filter((d: any) => {
          const data = d.data();
          if (!isAdmin) {
            return isJobAssignedToUser(data, user);
          }
          return true;
        })
        .map((d: any) => {
          const data = d.data();
          const dateStr = safeDate(data.bookedDate) || safeDate(data.createdAt) || '';
          return {
            id: d.id,
            status: data.status || 'pending',
            customerPrice: Number(data.customerPrice || 0),
            carrierCost: Number(data.carrierCost || 0),
            profit: Number(data.profit || (Number(data.customerPrice || 0) - Number(data.carrierCost || 0))),
            dateStr,
          };
        });
      setJobs(fetched);
      setLoading(false);
    }, (err: any) => {
      console.error('PerformanceChartsWidget error:', err);
      setLoading(false);
    });

    return () => unsub();
  }, [user, isAdmin]);

  const rangeJobs = useMemo(() => {
    const now = new Date();
    now.setHours(23, 59, 59, 999);
    const cutoff = new Date(now);
    if (timeRange === '7d') cutoff.setDate(now.getDate() - 7);
    else if (timeRange === '30d') cutoff.setDate(now.getDate() - 30);
    else cutoff.setMonth(now.getMonth() - 12);
    cutoff.setHours(0, 0, 0, 0);
    return jobs.filter(job => {
      if (job.status === 'cancelled') return false;
      if (!job.dateStr) return false;
      const d = new Date(job.dateStr + 'T12:00:00');
      return d >= cutoff && d <= now;
    });
  }, [jobs, timeRange]);

  const pipelineStatus = useMemo(() => {
    const counts: Record<string, number> = {};
    jobs.forEach(job => {
      const s = job.status || 'pending';
      counts[s] = (counts[s] || 0) + 1;
    });
    return STATUSES
      .filter(s => counts[s] > 0)
      .map(s => ({ name: STATUS_LABELS[s], value: counts[s], color: STATUS_COLORS[s], key: s }));
  }, [jobs]);

  const profitTrend = useMemo(() => {
    const dataMap = new Map<string, number>();
    const today = new Date();
    if (timeRange === '7d' || timeRange === '30d') {
      const days = timeRange === '7d' ? 7 : 30;
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        dataMap.set(d.toISOString().split('T')[0], 0);
      }
      rangeJobs.forEach(job => {
        if (job.dateStr && dataMap.has(job.dateStr)) {
          dataMap.set(job.dateStr, (dataMap.get(job.dateStr) || 0) + job.profit);
        }
      });
      return Array.from(dataMap.entries()).map(([date, profit]) => ({
        date: new Date(date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        profit,
      }));
    } else {
      for (let i = 11; i >= 0; i--) {
        const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
        dataMap.set(d.toISOString().substring(0, 7), 0);
      }
      rangeJobs.forEach(job => {
        if (job.dateStr) {
          const m = job.dateStr.substring(0, 7);
          if (dataMap.has(m)) dataMap.set(m, (dataMap.get(m) || 0) + job.profit);
        }
      });
      return Array.from(dataMap.entries()).map(([monthStr, profit]) => {
        const [y, m] = monthStr.split('-');
        return {
          date: new Date(parseInt(y), parseInt(m) - 1, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
          profit,
        };
      });
    }
  }, [rangeJobs, timeRange]);

  const revenueVsCost = useMemo(() => {
    const dataMap = new Map<string, { revenue: number; cost: number; profit: number }>();
    const today = new Date();
    if (timeRange === '7d' || timeRange === '30d') {
      const days = timeRange === '7d' ? 7 : 30;
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        dataMap.set(d.toISOString().split('T')[0], { revenue: 0, cost: 0, profit: 0 });
      }
      rangeJobs.forEach(job => {
        if (job.dateStr && dataMap.has(job.dateStr)) {
          const ex = dataMap.get(job.dateStr)!;
          dataMap.set(job.dateStr, { revenue: ex.revenue + job.customerPrice, cost: ex.cost + job.carrierCost, profit: ex.profit + job.profit });
        }
      });
      return Array.from(dataMap.entries()).map(([date, vals]) => ({
        date: new Date(date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        ...vals,
      }));
    } else {
      for (let i = 11; i >= 0; i--) {
        const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
        dataMap.set(d.toISOString().substring(0, 7), { revenue: 0, cost: 0, profit: 0 });
      }
      rangeJobs.forEach(job => {
        if (job.dateStr) {
          const m = job.dateStr.substring(0, 7);
          if (dataMap.has(m)) {
            const ex = dataMap.get(m)!;
            dataMap.set(m, { revenue: ex.revenue + job.customerPrice, cost: ex.cost + job.carrierCost, profit: ex.profit + job.profit });
          }
        }
      });
      return Array.from(dataMap.entries()).map(([monthStr, vals]) => {
        const [y, m] = monthStr.split('-');
        return {
          date: new Date(parseInt(y), parseInt(m) - 1, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
          ...vals,
        };
      });
    }
  }, [rangeJobs, timeRange]);

  const periodTotals = useMemo(() => ({
    revenue: rangeJobs.reduce((s, j) => s + j.customerPrice, 0),
    cost: rangeJobs.reduce((s, j) => s + j.carrierCost, 0),
    profit: rangeJobs.reduce((s, j) => s + j.profit, 0),
    jobs: rangeJobs.length,
  }), [rangeJobs]);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[1,2,3,4].map(i => <div key={i} className="h-20 bg-slate-100 rounded-2xl" />)}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 h-[320px] bg-slate-100 rounded-2xl" />
          <div className="h-[320px] bg-slate-100 rounded-2xl" />
        </div>
        <div className="h-[280px] bg-slate-100 rounded-2xl" />
      </div>
    );
  }

  const filterLabel = timeRange === '7d' ? 'Last 7 Days' : timeRange === '30d' ? 'Last 30 Days' : 'Last 12 Months';

  return (
    <div className="space-y-6">

      {/* Period KPI Strip — single Apple-style summary card */}
      <div className="apple-card rise-in overflow-hidden">
        <div className="grid grid-cols-2 sm:grid-cols-4 sm:divide-x divide-black/[0.06]">
          {[
            { label: 'Revenue', amount: periodTotals.revenue, prefix: '$', color: '#2563eb' },
            { label: 'Cost',    amount: periodTotals.cost,    prefix: '$', color: '#ea580c' },
            { label: 'Profit',  amount: periodTotals.profit,  prefix: '$', color: '#16a34a' },
            { label: 'Jobs',    amount: periodTotals.jobs,   prefix: '',  color: '#7c3aed' },
          ].map((stat, i) => (
            <div
              key={stat.label}
              className="rise-in px-6 py-5"
              style={{ animationDelay: `${i * 0.07}s` }}
            >
              <p className="eyebrow" style={{ marginBottom: 6 }}>{stat.label}</p>
              <p className="stat-num" style={{ fontSize: 26, fontWeight: 800, color: stat.color, letterSpacing: '-0.02em', lineHeight: 1.1 }}>
                <AnimatedNumber value={stat.amount} prefix={stat.prefix} duration={1000} />
              </p>
              <p style={{ fontSize: 12, color: '#86868b', marginTop: 4 }}>{filterLabel}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Row 1: Profit Trend + Pipeline Status */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

        {/* Profit Trend */}
        <div className="lg:col-span-2 apple-card overflow-hidden flex flex-col">
          <div className="px-6 py-5 flex items-center justify-between" style={{ borderBottom: '1px solid rgba(0,0,0,0.06)' }}>
            <div className="flex items-center gap-3">
              <div className="flex items-center justify-center" style={{ width: 40, height: 40, borderRadius: 12, background: 'rgba(22,163,74,0.12)' }}>
                <TrendingUp size={20} style={{ color: '#16a34a' }} />
              </div>
              <div>
                <h3 className="font-bold text-[17px]" style={{ color: '#1d1d1f' }}>Profit Trend</h3>
                <p className="text-[13px]" style={{ color: '#86868b' }}>{filterLabel} · Net Earnings</p>
              </div>
            </div>
            <div className="flex p-1 gap-0.5" style={{ background: '#f2f2f7', borderRadius: 12 }}>
              {(['7d', '30d', '1y'] as const).map(r => (
                <button
                  key={r}
                  onClick={() => setTimeRange(r)}
                  className={`px-3.5 py-1.5 text-[13px] font-semibold transition-all active:scale-95 ${timeRange === r ? 'bg-white text-[#1d1d1f]' : 'text-[#86868b] hover:text-[#1d1d1f]'}`}
                  style={timeRange === r ? { borderRadius: 9, boxShadow: '0 1px 4px rgba(0,0,0,0.12)' } : { borderRadius: 9 }}
                >
                  {r === '7d' ? '7D' : r === '30d' ? '30D' : '1Y'}
                </button>
              ))}
            </div>
          </div>
          <div className="flex-1 p-4 h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={profitTrend} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                <defs>
                  <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#34d399" stopOpacity={0.45} />
                    <stop offset="45%" stopColor="#10b981" stopOpacity={0.18} />
                    <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }} dy={8} minTickGap={timeRange === '7d' ? 10 : 20} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }} tickFormatter={(val) => `$${val >= 1000 ? (val / 1000).toFixed(1) + 'k' : val}`} width={55} />
                <RechartsTooltip content={<CustomTooltip />} cursor={{ stroke: '#cbd5e1', strokeWidth: 1, strokeDasharray: '4 4' }} />
                <Area type="monotone" dataKey="profit" name="Net Profit" stroke="#10b981" strokeWidth={3} fillOpacity={1} fill="url(#profitGrad)" animationDuration={1500} animationEasing="ease-out" dot={false} activeDot={{ r: 6, fill: '#10b981', stroke: '#fff', strokeWidth: 2.5, style: { filter: 'drop-shadow(0 2px 6px rgba(16,185,129,0.5))' } }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Pipeline Status Donut — ALL jobs, no time filter */}
        <div className="apple-card overflow-hidden flex flex-col">
          <div className="px-6 py-5" style={{ borderBottom: '1px solid rgba(0,0,0,0.06)' }}>
            <div className="flex items-center gap-3">
              <div className="flex items-center justify-center" style={{ width: 40, height: 40, borderRadius: 12, background: 'rgba(37,99,235,0.12)' }}>
                <PieChartIcon size={20} style={{ color: '#2563eb' }} />
              </div>
              <div>
                <h3 className="font-bold text-[17px]" style={{ color: '#1d1d1f' }}>Pipeline Status</h3>
                <p className="text-[13px] flex items-center gap-1.5" style={{ color: '#86868b' }}>
                  All Jobs ·
                  <span className="live-dot w-1.5 h-1.5 rounded-full bg-emerald-500 text-emerald-500" />
                  <span className="text-emerald-600 font-semibold">Real-time</span>
                </p>
              </div>
            </div>
          </div>
          <div className="flex-1 flex flex-col items-center justify-center p-4 relative" style={{ minHeight: 240 }}>
            {pipelineStatus.length > 0 ? (
              <>
                <div className="relative w-full" style={{ height: 190 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <RechartsTooltip content={<CustomPieTooltip />} />
                      <Pie
                        data={pipelineStatus}
                        cx="50%" cy="50%"
                        innerRadius={58} outerRadius={80}
                        paddingAngle={3} cornerRadius={5}
                        dataKey="value"
                        animationDuration={1400} animationEasing="ease-out"
                        stroke="none"
                        {...({
                          activeIndex: activeDonutIndex,
                          activeShape: renderDonutActiveShape,
                        } as any)}
                        onMouseEnter={(_, i) => setActiveDonutIndex(i)}
                        onMouseLeave={() => setActiveDonutIndex(undefined)}
                      >
                        {pipelineStatus.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={entry.color} style={{ cursor: 'pointer', transition: 'opacity 0.2s' }} opacity={activeDonutIndex === undefined || activeDonutIndex === index ? 1 : 0.35} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <p className="text-2xl font-black text-slate-900">
                      <AnimatedNumber value={jobs.length} duration={900} />
                    </p>
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total</p>
                  </div>
                </div>
                <div className="flex flex-wrap justify-center gap-x-3 gap-y-1.5 px-4 mt-1">
                  {pipelineStatus.map((s, i) => (
                    <div
                      key={s.key}
                      className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer transition-transform duration-150 hover:scale-105"
                      onMouseEnter={() => setActiveDonutIndex(i)}
                      onMouseLeave={() => setActiveDonutIndex(undefined)}
                    >
                      <div className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: s.color }} />
                      {s.name} ({s.value})
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="text-center text-slate-400">
                <PieChartIcon size={32} className="mx-auto mb-2 opacity-20" />
                <p className="text-sm font-semibold">No jobs found</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Row 2: Revenue vs Cost Bar Chart */}
      <div className="apple-card overflow-hidden flex flex-col">
        <div className="px-6 py-5 flex items-center gap-3" style={{ borderBottom: '1px solid rgba(0,0,0,0.06)' }}>
          <div className="flex items-center justify-center" style={{ width: 40, height: 40, borderRadius: 12, background: 'rgba(124,58,237,0.12)' }}>
            <BarChart2 size={20} style={{ color: '#7c3aed' }} />
          </div>
          <div>
            <h3 className="font-bold text-[17px]" style={{ color: '#1d1d1f' }}>Revenue vs Cost</h3>
            <p className="text-[13px]" style={{ color: '#86868b' }}>{filterLabel} · Customer Billing vs Carrier Cost</p>
          </div>
        </div>
        <div className="p-4 h-[260px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={revenueVsCost} margin={{ top: 5, right: 10, left: -10, bottom: 0 }} barSize={timeRange === '1y' ? 16 : 8}>
              <defs>
                <linearGradient id="revBarGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#60a5fa" />
                  <stop offset="100%" stopColor="#3b82f6" />
                </linearGradient>
                <linearGradient id="costBarGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#fb923c" />
                  <stop offset="100%" stopColor="#f97316" />
                </linearGradient>
                <linearGradient id="profitBarGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#34d399" />
                  <stop offset="100%" stopColor="#10b981" />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
              <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }} dy={8} minTickGap={timeRange === '7d' ? 10 : 20} />
              <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }} tickFormatter={(val) => `$${val >= 1000 ? (val / 1000).toFixed(0) + 'k' : val}`} width={50} />
              <RechartsTooltip content={<CustomBarTooltip />} cursor={{ fill: 'rgba(148,163,184,0.07)' }} />
              <Legend formatter={(value) => <span style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>{value}</span>} iconSize={10} iconType="circle" wrapperStyle={{ paddingTop: 8 }} />
              <Bar dataKey="revenue" name="Revenue" fill="url(#revBarGrad)" radius={[6, 6, 2, 2]} animationDuration={1100} animationBegin={0} animationEasing="ease-out" />
              <Bar dataKey="cost"    name="Cost"    fill="url(#costBarGrad)" radius={[6, 6, 2, 2]} animationDuration={1100} animationBegin={150} animationEasing="ease-out" />
              <Bar dataKey="profit"  name="Profit"  fill="url(#profitBarGrad)" radius={[6, 6, 2, 2]} animationDuration={1100} animationBegin={300} animationEasing="ease-out" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

    </div>
  );
}
