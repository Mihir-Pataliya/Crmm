import { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check } from 'lucide-react';

export type LeadStatus =
  | 'not_called'
  | 'attempted'
  | 'contacted'
  | 'followup_required'
  | 'interested'
  | 'quoting'
  | 'converted'
  | 'gatekeeper'
  | 'not_interested';

export interface StatusConfigItem {
  label: string;
  bg: string;
  text: string;
  border: string;
  dot: string;
  description: string;
}

export const STATUS_CONFIG: Record<LeadStatus, StatusConfigItem> = {
  not_called: {
    label: 'Not Contacted',
    bg: 'bg-slate-100',
    text: 'text-slate-700',
    border: 'border-slate-200',
    dot: 'bg-slate-400',
    description: 'New lead, never called'
  },
  attempted: {
    label: 'Attempted / Ringing',
    bg: 'bg-amber-50',
    text: 'text-amber-800',
    border: 'border-amber-200',
    dot: 'bg-amber-500',
    description: 'No answer or busy tone'
  },
  contacted: {
    label: 'Contacted / In Discussion',
    bg: 'bg-blue-50',
    text: 'text-blue-700',
    border: 'border-blue-200',
    dot: 'bg-blue-500',
    description: 'Spoke with prospect'
  },
  followup_required: {
    label: 'Follow-up Scheduled',
    bg: 'bg-indigo-50',
    text: 'text-indigo-700',
    border: 'border-indigo-200',
    dot: 'bg-indigo-500',
    description: 'Specific callback date/time set'
  },
  interested: {
    label: 'Interested / Warm',
    bg: 'bg-emerald-50',
    text: 'text-emerald-700',
    border: 'border-emerald-200',
    dot: 'bg-emerald-500',
    description: 'Strong interest in Hume rates'
  },
  quoting: {
    label: 'Quoting / Pricing Sent',
    bg: 'bg-purple-50',
    text: 'text-purple-700',
    border: 'border-purple-200',
    dot: 'bg-purple-500',
    description: 'Preparing or sent live quote'
  },
  converted: {
    label: 'Customer Won / Active',
    bg: 'bg-green-100',
    text: 'text-green-800',
    border: 'border-green-300',
    dot: 'bg-green-600',
    description: 'Booked job / active shipper'
  },
  gatekeeper: {
    label: 'Gatekeeper Blocked',
    bg: 'bg-orange-50',
    text: 'text-orange-700',
    border: 'border-orange-200',
    dot: 'bg-orange-400',
    description: 'Could not reach decision-maker'
  },
  not_interested: {
    label: 'Not Interested / Lost',
    bg: 'bg-rose-50',
    text: 'text-rose-700',
    border: 'border-rose-200',
    dot: 'bg-rose-400',
    description: 'Declined or wrong fit'
  }
};

export function normalizeLeadStatus(status?: string | null): LeadStatus {
  if (!status) return 'not_called';
  const clean = status.toLowerCase().trim().replace(/[\s\-\/\_]+/g, '_');
  if (clean in STATUS_CONFIG) return clean as LeadStatus;

  if (clean.includes('attempt') || clean.includes('ring')) return 'attempted';
  if (clean.includes('contact') || clean.includes('discuss')) return 'contacted';
  if (clean.includes('follow') || clean.includes('callback')) return 'followup_required';
  if (clean.includes('interest') || clean.includes('warm')) return 'interested';
  if (clean.includes('quot') || clean.includes('pricing')) return 'quoting';
  if (clean.includes('convert') || clean.includes('won') || clean.includes('active') || clean.includes('customer')) return 'converted';
  if (clean.includes('gatekeeper') || clean.includes('blocked')) return 'gatekeeper';
  if (clean.includes('lost') || clean.includes('not_interest') || clean.includes('decline')) return 'not_interested';
  if (clean.includes('not_call') || clean.includes('new')) return 'not_called';

  return 'not_called';
}

interface LeadStageDropdownProps {
  currentStatus?: string | null;
  onSelectStage: (newStatus: LeadStatus) => void;
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
}

export function LeadStageDropdown({
  currentStatus,
  onSelectStage,
  size = 'md',
  disabled = false,
  className = ''
}: LeadStageDropdownProps) {
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  // Robustly normalize status key
  const normalizedKey = normalizeLeadStatus(currentStatus);
  const currentCfg = STATUS_CONFIG[normalizedKey];

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (open) document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [open]);

  const sizeClasses = size === 'sm'
    ? 'px-2 py-0.5 text-[10px]'
    : 'px-2.5 py-1 text-[11px]';

  return (
    <div className={`relative inline-block text-left ${className}`} ref={dropdownRef}>
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) setOpen(!open);
        }}
        className={`inline-flex items-center gap-1.5 rounded-full font-bold border transition-all cursor-pointer hover:shadow-xs disabled:opacity-50 disabled:cursor-not-allowed ${sizeClasses} ${currentCfg.bg} ${currentCfg.text} ${currentCfg.border}`}
        title="Click to change lead stage"
      >
        <span className={`w-1.5 h-1.5 rounded-full ${currentCfg.dot}`} />
        <span>{currentCfg.label}</span>
        <ChevronDown size={size === 'sm' ? 10 : 12} className="opacity-60" />
      </button>

      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute left-0 mt-1.5 w-64 bg-white rounded-xl shadow-xl border border-slate-200 z-50 p-1.5 text-xs animate-in fade-in zoom-in-95 duration-100"
        >
          <div className="px-2.5 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-100 mb-1">
            Change Lead Stage
          </div>
          <div className="max-h-64 overflow-y-auto space-y-0.5">
            {(Object.keys(STATUS_CONFIG) as LeadStatus[]).map((st) => {
              const cfg = STATUS_CONFIG[st];
              const isSelected = normalizedKey === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onSelectStage(st);
                  }}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                    isSelected ? 'bg-slate-100 font-bold text-slate-900' : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${cfg.dot}`} />
                    <div>
                      <div className="text-xs leading-none">{cfg.label}</div>
                      <div className="text-[10px] text-slate-400 font-normal mt-0.5">{cfg.description}</div>
                    </div>
                  </div>
                  {isSelected && <Check size={12} className="text-orange-600 flex-shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default LeadStageDropdown;
