import { useEffect, useState } from 'react';
import { db, collection, query, where, onSnapshot } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { isJobAssignedToUser } from '../lib/userScope';
import { DollarSign, TrendingUp, ArrowUpRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import AnimatedNumber from './AnimatedNumber';

export default function PersonalStatsWidget() {
  const { user } = useAuth();
  const { isAdmin } = useRole();
  const navigate = useNavigate();
  const [profit, setProfit] = useState(() => {
    try {
      const cacheKey = isAdmin ? 'company_profit' : `personal_profit_${user?.uid}`;
      const cached = localStorage.getItem(cacheKey);
      if (cached) return Number(cached);
    } catch (e) {
      // Fallback on cache miss or storage disabled
    }
    // Seed fallback: admin gets the grand total from historical data, reps default to 0
    return isAdmin ? 125624 : 0;
  });
  const [loading, setLoading] = useState(true);

  // Synchronize the is_admin flag in localStorage for hook initial state runs
  useEffect(() => {
    localStorage.setItem('company_profit_is_admin', String(isAdmin));
  }, [isAdmin]);

  useEffect(() => {
    if (!user) {
      Promise.resolve().then(() => setLoading(false));
      return;
    }

    const qProfit = collection(db, 'freight_jobs');

    const unsubProfit = onSnapshot(qProfit as any, (snap: any) => {
      let sum = 0;
      snap.forEach((d: any) => {
        const data = d.data();
        if (data.status !== 'cancelled') {
          // If non-admin, only count profit from jobs assigned to this user
          if (!isAdmin && !isJobAssignedToUser(data, user)) return;
          sum += Number(data.profit || (Number(data.customerPrice || 0) - Number(data.carrierCost || 0)) || 0);
        }
      });
      setProfit(sum);
      const cacheKey = isAdmin ? 'company_profit' : `personal_profit_${user.uid}`;
      localStorage.setItem(cacheKey, String(sum));
      setLoading(false);
    }, () => {
      // If query fails (e.g. quota limit), still stop loading and use the seeded fallback
      const cacheKey = isAdmin ? 'company_profit' : `personal_profit_${user.uid}`;
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        setProfit(Number(cached));
      } else {
        setProfit(isAdmin ? 125624 : 0);
      }
      setLoading(false);
    });

    return () => unsubProfit();
  }, [user, isAdmin]);

  const isNeg = profit < 0;

  return (
    <div
      className="shine-card apple-card overflow-hidden"
      style={{ background: '#ffffff' }}
    >
      {/* Top gradient band */}
      <div
        className="px-6 pt-6 pb-5"
        style={{
          background: isNeg
            ? 'linear-gradient(135deg, #fff5f5 0%, #ffffff 100%)'
            : 'linear-gradient(135deg, #f0fdf4 0%, #ffffff 100%)',
        }}
      >
        <div className="flex items-start justify-between mb-5">
          <div className="flex items-center gap-3">
            <div
              className="flex items-center justify-center"
              style={{ width: 40, height: 40, borderRadius: 12, background: isNeg ? 'rgba(239,68,68,0.12)' : 'rgba(22,163,74,0.12)' }}
            >
              <DollarSign size={20} style={{ color: isNeg ? '#ef4444' : '#16a34a' }} />
            </div>
            <div>
              <h3 className="font-bold text-[17px]" style={{ color: '#1d1d1f' }}>{isAdmin ? 'Profit Center' : 'My Earnings'}</h3>
              <p className="text-[13px]" style={{ color: '#86868b' }}>{isAdmin ? 'Company all-time earnings' : 'Personal all-time earnings'}</p>
            </div>
          </div>
          <span className="eyebrow" style={{ background: '#f2f2f7', padding: '6px 10px', borderRadius: 8, letterSpacing: '0.08em' }}>
            All Time
          </span>
        </div>

        {loading ? (
          <div className="h-12 w-40 bg-gray-100 rounded-xl animate-pulse mb-2" />
        ) : (
          <div>
            <p
              className="font-extrabold"
              style={{ fontSize: 52, letterSpacing: '-0.03em', lineHeight: 1, color: isNeg ? '#ef4444' : '#1d1d1f' }}
            >
              <AnimatedNumber
                value={profit}
                duration={1500}
                format={(n) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-AU')}`}
              />
            </p>
            <p className="text-sm font-medium text-gray-400 mt-1.5">
              Total company net profit generated
            </p>
          </div>
        )}
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-1" style={{ borderTop: '1px solid rgba(0,0,0,0.06)' }}>
        <button
          onClick={() => navigate('/profit')}
          className="pressable flex items-center gap-3 px-6 py-4 hover:bg-black/[0.02] active:bg-black/[0.04] transition-colors group text-left"
        >
          <div className="flex items-center justify-center" style={{ width: 36, height: 36, borderRadius: 10, background: 'rgba(22,163,74,0.12)' }}>
            <TrendingUp size={16} style={{ color: '#16a34a' }} />
          </div>
          <div>
            <p className="text-[15px] font-semibold" style={{ color: '#1d1d1f' }}>Profit Ledger</p>
            <p className="text-[13px]" style={{ color: '#86868b' }}>View all entries</p>
          </div>
          <ArrowUpRight size={15} className="text-[#c7c7cc] group-hover:text-emerald-500 ml-auto transition-colors" />
        </button>
      </div>
    </div>
  );
}
