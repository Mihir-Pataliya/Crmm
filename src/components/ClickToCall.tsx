/**
 * ClickToCall — phone number button that opens the outbound line picker before calling.
 */
import { useState } from 'react';
import { Phone } from 'lucide-react';
import OutboundCallModal from './OutboundCallModal';

interface Props {
  number: string;
  contactName?: string;
  showNumber?: boolean;
  size?: 'sm' | 'md';
}

export default function ClickToCall({ number, contactName, showNumber = true, size = 'sm' }: Props) {
  const [showPicker, setShowPicker] = useState(false);

  if (!number || !number.trim()) return null;

  const iconSize = size === 'sm' ? 12 : 14;
  const btnClass = size === 'sm'
    ? 'inline-flex items-center gap-1 text-xs text-gray-600 hover:text-orange-600 group transition-colors'
    : 'inline-flex items-center gap-1.5 text-sm text-gray-700 hover:text-orange-600 group transition-colors';

  return (
    <>
      <button
        onClick={(e) => { e.stopPropagation(); setShowPicker(true); }}
        className={btnClass}
        title={`Call ${number}`}
      >
        <span className="w-5 h-5 rounded-full bg-orange-50 group-hover:bg-orange-100 flex items-center justify-center transition-colors flex-shrink-0">
          <Phone size={iconSize} className="text-orange-500" />
        </span>
        {showNumber && (
          <span className="font-mono group-hover:underline">{number}</span>
        )}
      </button>

      {showPicker && (
        <OutboundCallModal
          toNumber={number}
          toName={contactName}
          onClose={() => setShowPicker(false)}
        />
      )}
    </>
  );
}
