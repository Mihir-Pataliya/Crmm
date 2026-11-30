import { DragDropContext, Droppable, type DropResult } from '@hello-pangea/dnd';
import type { Deal } from '../../types/crm';
import { formatMoney, isOverdue } from './dealUtils';
import DealCard from '../DealCard';

interface DealsBoardProps {
  deals: Deal[];
  stages: string[];
  onStageChange: (dealId: string, newStage: string) => void;
  onEditDeal: (deal: Deal) => void;
}

export default function DealsBoard({ deals, stages, onStageChange, onEditDeal }: DealsBoardProps) {
  const finalStage = stages[stages.length - 1];

  const handleDragEnd = (result: DropResult) => {
    const { destination, source, draggableId } = result;
    if (!destination) return;
    if (destination.droppableId === source.droppableId && destination.index === source.index) return;
    onStageChange(draggableId, destination.droppableId);
  };

  const dealsByStage = stages.reduce<Record<string, Deal[]>>((acc, stage) => {
    acc[stage] = deals.filter((d) => (d.stage || stages[0]) === stage);
    return acc;
  }, {});

  return (
    <DragDropContext onDragEnd={handleDragEnd}>
      <div className="flex h-full min-w-max" style={{ gap: 20 }}>
        {stages.map((stage) => {
          const stageDeals = dealsByStage[stage];
          const stageValue = stageDeals.reduce((s, d) => s + (d.amount || 0), 0);

          return (
            <div key={stage} style={{ width: 340, display: 'flex', flexDirection: 'column', height: '100%' }}>
              {/* Column header */}
              <div style={{ marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <h3 style={{ fontSize: 13.5, fontWeight: 800, color: '#0f172a', margin: 0, letterSpacing: '-0.01em' }}>
                    {stage}
                  </h3>
                  <span style={{
                    background: 'rgba(15,23,100,0.05)', color: '#64748b', fontSize: 10.5,
                    fontWeight: 800, padding: '2px 6px', borderRadius: 6
                  }}>
                    {stageDeals.length}
                  </span>
                </div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#94a3b8' }}>
                  {formatMoney(stageValue)}
                </div>
              </div>

              {/* Drop zone */}
              <div style={{ flex: 1, position: 'relative' }}>
                <Droppable droppableId={stage}>
                  {(provided, snapshot) => (
                    <div
                      ref={provided.innerRef}
                      {...provided.droppableProps}
                      className="custom-scrollbar"
                      style={{
                        height: '100%',
                        overflowY: 'auto',
                        paddingBottom: 40,
                        borderRadius: 16,
                        background: snapshot.isDraggingOver ? 'rgba(249,115,22,0.04)' : 'transparent',
                        border: snapshot.isDraggingOver ? '1px dashed rgba(249,115,22,0.4)' : '1px dashed transparent',
                        transition: 'background 0.2s, border 0.2s',
                      }}
                    >
                      {stageDeals.map((deal, index) => (
                        <DealCard
                          key={deal.id}
                          deal={deal}
                          index={index}
                          overdue={isOverdue(deal, finalStage)}
                          onEdit={onEditDeal}
                        />
                      ))}
                      {stageDeals.length === 0 && (
                        <div style={{
                          height: 100,
                          borderRadius: 14,
                          border: '1.5px dashed rgba(15,23,100,0.08)',
                          background: 'rgba(255,255,255,0.4)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          fontSize: 12.5, fontWeight: 700, color: '#94a3b8',
                        }}>
                          Drop deal here
                        </div>
                      )}
                      {provided.placeholder}
                    </div>
                  )}
                </Droppable>
              </div>
            </div>
          );
        })}
      </div>
    </DragDropContext>
  );
}
