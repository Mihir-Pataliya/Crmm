import { Draggable } from '@hello-pangea/dnd';
import { Briefcase, Mail } from 'lucide-react';
import type { Candidate } from '../types/crm';

interface Props {
  candidate: Candidate;
  index: number;
}

export default function CandidateCard({ candidate, index }: Props) {
  return (
    <Draggable draggableId={candidate.id} index={index}>
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.draggableProps}
          {...provided.dragHandleProps}
          className={`bg-white p-5 rounded-2xl border mb-3 group transition-all duration-300
            ${snapshot.isDragging 
              ? 'shadow-2xl border-[var(--color-primary)] rotate-2 ring-4 ring-orange-500/20 z-50' 
              : 'border-transparent shadow-sm hover:shadow-xl hover:-translate-y-1 hover:border-indigo-50'
            }`}
        >
          <div className="flex justify-between items-start mb-2">
            <h4 className="font-bold text-gray-900 text-sm">{candidate.name}</h4>
          </div>
          
          <div className="flex items-center gap-2 text-xs text-gray-600 mb-3">
            <Briefcase size={14} className="text-gray-500" />
            <span className="font-medium truncate">{candidate.role}</span>
          </div>

          <div className="flex items-center gap-2 text-xs text-gray-600 mb-4">
            <Mail size={14} className="text-gray-500" />
            <span className="truncate">{candidate.email}</span>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-gray-100">
            <div className="flex -space-x-2">
              <div 
                className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white border-2 border-white"
                style={{ backgroundColor: 'var(--color-primary)' }}
                title={candidate.ownerName}
              >
                {candidate.ownerAvatar}
              </div>
            </div>
            
            <span className="text-[10px] font-bold px-2 py-1 bg-gray-100 text-gray-600 rounded-md">
              {candidate.source || 'Direct'}
            </span>
          </div>
        </div>
      )}
    </Draggable>
  );
}
