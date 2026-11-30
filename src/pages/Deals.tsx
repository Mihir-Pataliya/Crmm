import { useState, useEffect, useCallback, useMemo } from 'react';
import { Plus, Search, ChevronRight, LayoutGrid, List, Archive } from 'lucide-react';
import toast from 'react-hot-toast';
import { db, collection, onSnapshot, doc, updateDoc, deleteDoc, query, where } from '../lib/firebase';
import { DEAL_PIPELINES, DEFAULT_PIPELINE_ID, type Deal } from '../types/crm';
import { formatMoney } from '../components/deals/dealUtils';
import DealsBoard from '../components/deals/DealsBoard';
import DealsList from '../components/deals/DealsList';
import type { DealSortKey } from '../components/deals/DealsList';
import DealsArchived from '../components/deals/DealsArchived';
import CreateDealModal from '../components/CreateDealModal';
import EditDealModal from '../components/EditDealModal';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { apiFetch } from '../lib/api';
import { getBackendUrl } from '../lib/backendUrl';

type DealsView = 'board' | 'list' | 'archived';

const SORT_OPTIONS: { key: DealSortKey; label: string }[] = [
  { key: 'nextActivityDate', label: 'Next activity' },
  { key: 'closeDate', label: 'Expected close' },
  { key: 'value', label: 'Value' },
  { key: 'createdAt', label: 'Created' },
  { key: 'name', label: 'Name' },
];

function sortValue(d: Deal, key: DealSortKey): number | string {
  switch (key) {
    case 'value': return d.amount || 0;
    case 'name': return (d.name || '').toLowerCase();
    case 'stage': return (d.stage || '').toLowerCase();
    case 'closeDate': return d.closeDate ? new Date(d.closeDate).getTime() : Number.MAX_SAFE_INTEGER;
    case 'nextActivityDate': return d.nextActivityDate ? new Date(d.nextActivityDate).getTime() : Number.MAX_SAFE_INTEGER;
    case 'createdAt': return d.createdAt ? new Date(d.createdAt).getTime() : 0;
  }
}

const selectStyle: React.CSSProperties = {
  padding: '8px 12px', background: '#fff', border: '1.5px solid rgba(0,0,0,0.07)',
  borderRadius: 10, fontSize: 13, fontWeight: 600, color: '#0f172a',
  outline: 'none', cursor: 'pointer', boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
};

export default function Deals() {
  const { user } = useAuth();
  const { isAdmin, myTeamMemberIds } = useRole();
  const [deals, setDeals] = useState<Deal[]>([]);
  const [view, setView] = useState<DealsView>('board');
  const [pipelineId, setPipelineId] = useState(DEFAULT_PIPELINE_ID);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<DealSortKey>('closeDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [ownerFilter, setOwnerFilter] = useState('all');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingDeal, setEditingDeal] = useState<Deal | null>(null);

  useEffect(() => {
    if (!user || myTeamMemberIds.length === 0) return;

    let q;
    if (isAdmin) {
      q = query(collection(db, 'deals'), where('userId', 'in', myTeamMemberIds.slice(0, 10)));
    } else {
      q = query(collection(db, 'deals'), where('userId', '==', user.uid));
    }

    const unsubscribe = onSnapshot(q, (snapshot) => {
      setDeals(snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as Deal[]);
    }, (error) => {
      console.error("Error loading deals:", error);
    });
    return () => unsubscribe();
  }, [user, isAdmin, myTeamMemberIds]);

  // 'n' opens the add-deal modal (unless typing somewhere)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === 'n' && !isModalOpen && !editingDeal && !/INPUT|TEXTAREA|SELECT/.test(t.tagName)) {
        setIsModalOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isModalOpen, editingDeal]);

  const pipeline = useMemo(
    () => DEAL_PIPELINES.find((p) => p.id === pipelineId) || DEAL_PIPELINES[0],
    [pipelineId]
  );
  const finalStage = pipeline.stages[pipeline.stages.length - 1];

  const ownerNames = useMemo(
    () => Array.from(new Set(deals.filter((d) => !d.archived).map((d) => d.ownerName).filter(Boolean))).sort(),
    [deals]
  );

  const visibleDeals = useMemo(() => {
    const qStr = searchQuery.toLowerCase().trim();
    const filtered = deals.filter((d) => {
      if (d.archived) return false;
      if ((d.pipelineId || DEFAULT_PIPELINE_ID) !== pipelineId) return false;
      if (ownerFilter !== 'all' && d.ownerName !== ownerFilter) return false;
      if (!qStr) return true;
      return [d.name, d.ownerName, d.companyName, d.contactName, d.origin, d.destination]
        .some((v) => (v || '').toLowerCase().includes(qStr));
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const va = sortValue(a, sortKey);
      const vb = sortValue(b, sortKey);
      let cmp: number;
      if (typeof va === 'number' && typeof vb === 'number') {
        cmp = va - vb;
      } else {
        cmp = String(va).localeCompare(String(vb));
      }
      return cmp * dir;
    });
  }, [deals, pipelineId, searchQuery, ownerFilter, sortKey, sortDir]);

  const archivedDeals = useMemo(() => deals.filter((d) => d.archived), [deals]);

  const totalValue = visibleDeals.reduce((s, d) => s + (d.amount || 0), 0);

  const handleStageChange = useCallback(async (dealId: string, newStage: string) => {
    const prev = deals.find((d) => d.id === dealId);
    if (!prev || prev.stage === newStage) return;
    const prevStage = prev.stage;

    // Optimistic UI update
    setDeals((prevDeals) => prevDeals.map((d) =>
      d.id === dealId ? { ...d, stage: newStage } : d
    ));

    try {
      await updateDoc(doc(db, 'deals', dealId), { stage: newStage });

      // If the deal reached the final stage, send Slack notification
      const stages = (DEAL_PIPELINES.find((p) => p.id === (prev.pipelineId || DEFAULT_PIPELINE_ID)) || DEAL_PIPELINES[0]).stages;
      if (newStage === stages[stages.length - 1]) {
        const backendUrl = getBackendUrl();
        apiFetch(`${backendUrl}/api/slack/notify-event`, {
          method: 'POST',
          body: JSON.stringify({
            eventType: 'deal_won',
            data: {
              dealName: prev.name,
              amount: prev.amount,
              owner: prev.ownerName || user?.displayName || 'A team member'
            }
          })
        }).catch((err) => console.error("Slack notification failed:", err));
      }
    } catch (error) {
      console.error("Error updating deal stage:", error);
      // Roll back the optimistic update
      setDeals((prevDeals) => prevDeals.map((d) =>
        d.id === dealId ? { ...d, stage: prevStage } : d
      ));
      toast.error('Could not move deal — please try again');
    }
  }, [deals, user]);

  const handleArchive = useCallback(async (deal: Deal) => {
    try {
      await updateDoc(doc(db, 'deals', deal.id), { archived: true, archivedAt: new Date().toISOString() });
      toast.success('Deal archived');
    } catch (error) {
      console.error("Error archiving deal:", error);
      toast.error('Could not archive deal');
    }
  }, []);

  const handleRestore = useCallback(async (deal: Deal) => {
    try {
      await updateDoc(doc(db, 'deals', deal.id), { archived: false });
      toast.success('Deal restored');
    } catch (error) {
      console.error("Error restoring deal:", error);
      toast.error('Could not restore deal');
    }
  }, []);

  const handleDelete = useCallback(async (deal: Deal) => {
    if (!window.confirm(`Delete "${deal.name}" permanently? This cannot be undone.`)) return;
    try {
      await deleteDoc(doc(db, 'deals', deal.id));
      toast.success('Deal deleted');
    } catch (error) {
      console.error("Error deleting deal:", error);
      toast.error('Could not delete deal');
    }
  }, []);

  const handleSortChange = useCallback((key: DealSortKey) => {
    if (key === sortKey) {
      setSortDir((prevDir) => (prevDir === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  }, [sortKey]);

  const viewTabs: { id: DealsView; label: string; icon: React.ReactNode; count: number }[] = [
    { id: 'board', label: 'Board', icon: <LayoutGrid size={14} />, count: visibleDeals.length },
    { id: 'list', label: 'List', icon: <List size={14} />, count: visibleDeals.length },
    { id: 'archived', label: 'Archived', icon: <Archive size={14} />, count: archivedDeals.length },
  ];

  return (
    <div className="h-[calc(100vh-58px)] flex flex-col overflow-hidden" style={{ background: 'var(--color-bg)' }}>
      {/* ── Header ── */}
      <div className="fade-up flex-shrink-0" style={{ padding: '28px 28px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <nav style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#94a3b8', marginBottom: 6 }}>
              <span style={{ fontWeight: 600 }}>CRM</span>
              <ChevronRight size={12} />
              <span style={{ color: '#f97316', fontWeight: 700 }}>Deals</span>
            </nav>
            <h1 style={{ fontSize: 26, fontWeight: 900, color: '#0f172a', letterSpacing: '-0.04em', margin: 0, lineHeight: 1.1 }}>
              Deals
            </h1>
            <p style={{ color: '#64748b', fontSize: 13, marginTop: 5, fontWeight: 500 }}>
              {visibleDeals.length} open deals • {formatMoney(totalValue)} pipeline value
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ position: 'relative', width: 240 }}>
              <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', pointerEvents: 'none' }} />
              <input
                type="text"
                placeholder="Search deals..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  width: '100%', paddingLeft: 34, paddingRight: 14,
                  paddingTop: 8, paddingBottom: 8,
                  background: '#fff', border: '1.5px solid rgba(0,0,0,0.07)',
                  borderRadius: 10, fontSize: 13, fontWeight: 500, color: '#0f172a',
                  outline: 'none', transition: 'all 0.2s',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                }}
                onFocus={(e) => { e.currentTarget.style.borderColor = '#f97316'; e.currentTarget.style.boxShadow = '0 0 0 3px rgba(249,115,22,0.1)'; }}
                onBlur={(e) => { e.currentTarget.style.borderColor = 'rgba(0,0,0,0.07)'; e.currentTarget.style.boxShadow = '0 1px 3px rgba(0,0,0,0.04)'; }}
              />
            </div>
            <button
              onClick={() => setIsModalOpen(true)}
              className="btn-brand"
              style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '8px 18px', fontSize: 13 }}
              title="New deal (press N)"
            >
              <Plus size={15} strokeWidth={2.5} /> Deal
            </button>
          </div>
        </div>

        {/* ── Toolbar: views, pipeline, filters ── */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
          <div style={{
            display: 'flex', background: '#fff', border: '1.5px solid rgba(0,0,0,0.07)',
            borderRadius: 10, padding: 3, boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          }}>
            {viewTabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setView(tab.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 7,
                  padding: '6px 14px', borderRadius: 7, border: 'none', cursor: 'pointer',
                  fontSize: 12.5, fontWeight: 800,
                  background: view === tab.id ? '#0f172a' : 'transparent',
                  color: view === tab.id ? '#fff' : '#64748b',
                  transition: 'all 0.15s',
                }}
              >
                {tab.icon}
                {tab.label}
                <span style={{
                  fontSize: 10.5, fontWeight: 800, padding: '1px 6px', borderRadius: 6,
                  background: view === tab.id ? 'rgba(255,255,255,0.2)' : 'rgba(15,23,100,0.06)',
                  color: view === tab.id ? '#fff' : '#64748b',
                }}>
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          <select value={pipelineId} onChange={(e) => setPipelineId(e.target.value)} style={selectStyle} title="Pipeline">
            {DEAL_PIPELINES.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>

          {ownerNames.length > 1 && (
            <select value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)} style={selectStyle} title="Owner">
              <option value="all">All owners</option>
              {ownerNames.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          )}

          {view === 'list' && (
            <select
              value={sortKey}
              onChange={(e) => handleSortChange(e.target.value as DealSortKey)}
              style={selectStyle}
              title="Sort by"
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.key} value={o.key}>Sort: {o.label}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* ── Content ── */}
      {view === 'board' ? (
        <div className="flex-1 overflow-x-auto overflow-y-hidden custom-scrollbar fade-up" style={{ padding: '0 28px 28px', animationDelay: '0.05s' }}>
          <DealsBoard deals={visibleDeals} stages={pipeline.stages} onStageChange={handleStageChange} onEditDeal={setEditingDeal} />
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto custom-scrollbar fade-up" style={{ padding: '0 28px 28px', animationDelay: '0.05s' }}>
          {view === 'list' ? (
            <DealsList
              deals={visibleDeals}
              sortKey={sortKey}
              sortDir={sortDir}
              onSortChange={handleSortChange}
              onArchive={handleArchive}
              onEditDeal={setEditingDeal}
              finalStage={finalStage}
            />
          ) : (
            <DealsArchived
              deals={archivedDeals}
              onRestore={handleRestore}
              onDelete={handleDelete}
              onViewActive={() => setView('board')}
            />
          )}
        </div>
      )}

      {isModalOpen && <CreateDealModal onClose={() => setIsModalOpen(false)} />}
      {editingDeal && <EditDealModal deal={editingDeal} onClose={() => setEditingDeal(null)} />}
    </div>
  );
}
