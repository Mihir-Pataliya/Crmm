import { useState, useEffect, useCallback } from 'react';
import { DragDropContext, Droppable, type DropResult } from '@hello-pangea/dnd';
import { Plus, Filter, ChevronRight } from 'lucide-react';
import { db, collection, onSnapshot, doc, updateDoc, query, where } from '../lib/firebase';
import { RECRUITMENT_STAGES, type Candidate } from '../types/crm';
import CandidateCard from '../components/CandidateCard';
import CreateCandidateModal from '../components/CreateCandidateModal';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';

export default function Recruitment() {
  const { user } = useAuth();
  const { isAdmin, myTeamMemberIds } = useRole();
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearch, setShowSearch] = useState(false);

  useEffect(() => {
    if (!user || myTeamMemberIds.length === 0) return;

    let q;
    if (isAdmin) {
      q = query(collection(db, 'candidates'), where('userId', 'in', myTeamMemberIds.slice(0, 10)));
    } else {
      q = query(collection(db, 'candidates'), where('userId', '==', user.uid));
    }

    const unsubscribe = onSnapshot(q, (snapshot) => {
      setCandidates(snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as Candidate[]);
    });
    return () => unsubscribe();
  }, [user, isAdmin, myTeamMemberIds]);

  const onDragEnd = useCallback(async (result: DropResult) => {
    const { destination, source, draggableId } = result;

    if (!destination) return;
    if (destination.droppableId === source.droppableId && destination.index === source.index) return;

    // Optimistic UI Update
    const newStage = destination.droppableId;
    setCandidates(prev => prev.map(c => 
      c.id === draggableId ? { ...c, stage: newStage } : c
    ));

    // Firebase Update
    try {
      const candidateRef = doc(db, 'candidates', draggableId);
      await updateDoc(candidateRef, { stage: newStage });
    } catch (error) {
      console.error("Error updating candidate stage:", error);
    }
  }, []);

  // Filter candidates in memory
  const filteredCandidates = candidates.filter(candidate => {
    const queryStr = searchQuery.toLowerCase().trim();
    if (!queryStr) return true;
    return (candidate.name || '').toLowerCase().includes(queryStr) ||
           (candidate.role || '').toLowerCase().includes(queryStr) ||
           (candidate.email || '').toLowerCase().includes(queryStr);
  });

  // Group filtered candidates by stage
  const candidatesByStage = RECRUITMENT_STAGES.reduce((acc, stage) => {
    acc[stage] = filteredCandidates.filter(c => c.stage === stage);
    return acc;
  }, {} as Record<string, Candidate[]>);

  return (
    <div className="h-[calc(100vh-58px)] flex flex-col custom-scrollbar" style={{ background: 'var(--color-bg)' }}>
      {/* Header Area */}
      <div className="fade-up shrink-0" style={{ padding: '28px 28px 20px', maxWidth: 1600, margin: '0 auto', width: '100%' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <nav style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#94a3b8', marginBottom: 6 }}>
              <span style={{ fontWeight: 600 }}>CRM</span>
              <ChevronRight size={12} />
              <span style={{ color: '#f97316', fontWeight: 700 }}>Recruitment</span>
            </nav>
            <h1 style={{ fontSize: 26, fontWeight: 900, color: '#0f172a', letterSpacing: '-0.04em', margin: 0, lineHeight: 1.1 }}>
              Remote Hiring Pipeline
            </h1>
          </div>
        <div className="flex items-center gap-2">
          {showSearch && (
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search candidates..."
              className="px-3 py-1.5 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/20 w-44 animate-in slide-in-from-right-2 duration-200 bg-white"
            />
          )}
          <button
            onClick={() => {
              setShowSearch(!showSearch);
              if (showSearch) setSearchQuery('');
            }}
            className={`p-2 rounded-lg border shadow-sm transition-all ${
              showSearch 
                ? 'bg-orange-50 border-orange-200 text-orange-600'
                : 'bg-white border-gray-200 text-gray-500 hover:text-[var(--color-primary)]'
            }`}
            title="Filter candidates"
          >
            <Filter size={18} />
          </button>
          <button 
            onClick={() => setIsModalOpen(true)}
            className="bg-[var(--color-primary)] text-white px-5 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 hover:bg-orange-700 transition-all shadow-md shadow-orange-500/20"
          >
            <Plus size={16} />
            Add Candidate
          </button>
        </div>
      </div>
      </div>

      {/* Kanban Board */}
      <div className="flex-1 overflow-x-auto pb-6 px-7 custom-scrollbar fade-up" style={{ maxWidth: 1600, margin: '0 auto', width: '100%' }}>
        <DragDropContext onDragEnd={onDragEnd}>
          <div className="flex gap-5 h-full min-w-max">
            {RECRUITMENT_STAGES.map((stage) => (
              <div key={stage} className="w-[340px] flex flex-col flex-shrink-0">
                {/* Column Header */}
                <div className="p-3 mb-3 flex justify-between items-center bg-white/40 rounded-xl backdrop-blur-sm border border-white/60">
                  <h3 className="font-bold text-gray-800 text-sm">{stage}</h3>
                  <span className="text-xs font-bold text-gray-500 bg-white shadow-sm px-2.5 py-1 rounded-full border border-gray-100">
                    {candidatesByStage[stage].length}
                  </span>
                </div>

                {/* Drop Zone */}
                <Droppable droppableId={stage}>
                  {(provided, snapshot) => (
                    <div
                      ref={provided.innerRef}
                      {...provided.droppableProps}
                      className={`flex-1 overflow-y-auto custom-scrollbar transition-all rounded-2xl ${
                        snapshot.isDraggingOver ? 'bg-orange-50/50 ring-2 ring-orange-500/20' : ''
                      }`}
                    >
                      {candidatesByStage[stage].map((candidate, index) => (
                        <CandidateCard key={candidate.id} candidate={candidate} index={index} />
                      ))}
                      {candidatesByStage[stage].length === 0 && (
                        <div className="h-24 border-2 border-dashed border-gray-200 rounded-lg flex items-center justify-center text-xs font-bold text-gray-400 opacity-50">
                          Drop candidates here
                        </div>
                      )}
                      {provided.placeholder}
                    </div>
                  )}
                </Droppable>
              </div>
            ))}
          </div>
        </DragDropContext>
      </div>

      {isModalOpen && <CreateCandidateModal onClose={() => setIsModalOpen(false)} />}
    </div>
  );
}
