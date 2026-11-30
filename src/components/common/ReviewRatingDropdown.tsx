import { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check, Star, ThumbsUp, Minus, AlertTriangle, Ban, HelpCircle } from 'lucide-react';

export type ReviewRating = 'excellent' | 'good' | 'fair' | 'poor' | 'terrible';

export interface RatingConfigItem {
  key: ReviewRating;
  label: string;
  bg: string;
  text: string;
  border: string;
  dot: string;
  badgeBg: string;
  description: string;
  stars: string;
}

export const RATING_CONFIG: Record<ReviewRating, RatingConfigItem> = {
  excellent: {
    key: 'excellent',
    label: 'Excellent',
    bg: 'bg-emerald-50',
    text: 'text-emerald-700',
    border: 'border-emerald-200',
    dot: 'bg-emerald-500',
    badgeBg: 'bg-emerald-500',
    description: 'High-value, reliable, top priority partner',
    stars: '★★★★★'
  },
  good: {
    key: 'good',
    label: 'Good',
    bg: 'bg-blue-50',
    text: 'text-blue-700',
    border: 'border-blue-200',
    dot: 'bg-blue-500',
    badgeBg: 'bg-blue-500',
    description: 'Solid opportunity, positive interactions',
    stars: '★★★★☆'
  },
  fair: {
    key: 'fair',
    label: 'Fair',
    bg: 'bg-amber-50',
    text: 'text-amber-700',
    border: 'border-amber-200',
    dot: 'bg-amber-500',
    badgeBg: 'bg-amber-500',
    description: 'Moderate potential, needs regular follow-up',
    stars: '★★★☆☆'
  },
  poor: {
    key: 'poor',
    label: 'Poor',
    bg: 'bg-orange-50',
    text: 'text-orange-700',
    border: 'border-orange-200',
    dot: 'bg-orange-500',
    badgeBg: 'bg-orange-500',
    description: 'Low response, high friction, tight pricing',
    stars: '★★☆☆☆'
  },
  terrible: {
    key: 'terrible',
    label: 'Terrible',
    bg: 'bg-rose-50',
    text: 'text-rose-700',
    border: 'border-rose-200',
    dot: 'bg-rose-500',
    badgeBg: 'bg-rose-500',
    description: 'Blacklisted, non-payer, or hostile',
    stars: '★☆☆☆☆'
  }
};

export const UNRATED_CONFIG = {
  label: 'No Review',
  bg: 'bg-slate-50',
  text: 'text-slate-500',
  border: 'border-slate-200',
  dot: 'bg-slate-300',
  badgeBg: 'bg-slate-300',
  description: 'Unrated — click to add review rating',
  stars: '☆☆☆☆☆'
};

export const REVIEW_RATINGS = RATING_CONFIG;

export function normalizeReviewRating(val?: string | null): ReviewRating | null {
  if (!val) return null;
  const clean = val.toLowerCase().trim().replace(/[\s\-\_]+/g, '');
  if (clean === 'excellent' || clean === '5' || clean === '5star' || clean === '5stars') return 'excellent';
  if (clean === 'good' || clean === '4' || clean === '4star' || clean === '4stars') return 'good';
  if (clean === 'fair' || clean === 'average' || clean === '3' || clean === '3star' || clean === '3stars') return 'fair';
  if (clean === 'poor' || clean === '2' || clean === '2star' || clean === '2stars') return 'poor';
  if (clean === 'terrible' || clean === 'bad' || clean === 'blacklist' || clean === '1' || clean === '1star' || clean === '1stars') return 'terrible';
  return null;
}

interface ReviewRatingDropdownProps {
  currentRating?: string | null;
  onSelectRating: (newRating: ReviewRating | null) => void;
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
  showStars?: boolean;
}

export default function ReviewRatingDropdown({
  currentRating,
  onSelectRating,
  size = 'md',
  disabled = false,
  className = '',
  showStars = false
}: ReviewRatingDropdownProps) {
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const normalized = normalizeReviewRating(currentRating);
  const currentCfg = normalized ? RATING_CONFIG[normalized] : UNRATED_CONFIG;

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
        className={`inline-flex items-center gap-1.5 rounded-full font-bold border transition-all cursor-pointer hover:shadow-xs disabled:opacity-50 disabled:cursor-not-allowed select-none ${sizeClasses} ${currentCfg.bg} ${currentCfg.text} ${currentCfg.border}`}
        title={`Review Rating: ${currentCfg.label} (${currentCfg.description})`}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${currentCfg.dot} shrink-0`} />
        <span>{currentCfg.label}</span>
        {showStars && normalized && (
          <span className="text-[10px] tracking-tight opacity-75 hidden sm:inline ml-0.5">
            {RATING_CONFIG[normalized].stars}
          </span>
        )}
        <ChevronDown size={size === 'sm' ? 10 : 12} className="opacity-60 shrink-0" />
      </button>

      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute left-0 mt-1.5 w-60 bg-white rounded-xl shadow-xl border border-slate-200 z-50 p-1.5 text-xs animate-in fade-in zoom-in-95 duration-100"
        >
          <div className="px-2.5 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-100 mb-1 flex items-center justify-between">
            <span>Customer Review / Quality</span>
          </div>

          <div className="space-y-0.5">
            {(Object.keys(RATING_CONFIG) as ReviewRating[]).map((ratingKey) => {
              const cfg = RATING_CONFIG[ratingKey];
              const isSelected = normalized === ratingKey;
              return (
                <button
                  key={ratingKey}
                  type="button"
                  onClick={() => {
                    onSelectRating(ratingKey);
                    setOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between transition-colors cursor-pointer ${
                    isSelected ? 'bg-orange-50/80 font-bold text-slate-900' : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full ${cfg.dot} shrink-0`} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-xs text-slate-800">{cfg.label}</span>
                        <span className="text-[10px] text-amber-500 font-mono tracking-tighter">
                          {cfg.stars}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 truncate max-w-[170px]">
                        {cfg.description}
                      </p>
                    </div>
                  </div>
                  {isSelected && <Check size={14} className="text-orange-600 shrink-0" />}
                </button>
              );
            })}

            {/* Clear option if rated */}
            {normalized && (
              <button
                type="button"
                onClick={() => {
                  onSelectRating(null);
                  setOpen(false);
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-slate-500 hover:bg-slate-50 hover:text-slate-700 text-[11px] font-medium border-t border-slate-100 mt-1 flex items-center justify-between cursor-pointer"
              >
                <span>Clear Rating (Unrated)</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
