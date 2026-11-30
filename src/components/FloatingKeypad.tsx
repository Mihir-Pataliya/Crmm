import { useState, useEffect, useRef } from 'react';
import { Phone, X } from 'lucide-react';
import { useDialer } from '../contexts/DialerContext';
import { useAuth } from '../contexts/AuthContext';
import TwilioDialerKeypad from './TwilioDialerKeypad';


export default function FloatingKeypad() {
  const { user } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const { isOpen: isDialerOpen } = useDialer();
  const keypadRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isDialerOpen) {
      const timer = setTimeout(() => {
        setIsOpen(false);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [isDialerOpen]);

  // Removed outside click listener so the dialer only closes when explicitly closed.

  if (!user) return null;
  if (isDialerOpen) return null;
  
  return (
    <div className="relative">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 bg-white border border-gray-200 text-gray-700 px-4 py-2 rounded-lg font-medium hover:bg-gray-50 hover:border-gray-300 transition-colors shadow-sm active:scale-95"
        title={isOpen ? "Close Dialer" : "Open Dialer"}
      >
        <Phone size={16} className="text-orange-500" />
        Dialer
      </button>

      {/* Pop-up Keypad */}
      {isOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
          <div ref={keypadRef} className="absolute top-full right-0 mt-3 w-80 z-50 animate-in slide-in-from-top-2 fade-in duration-200">
            <div className="relative shadow-2xl rounded-2xl overflow-hidden border border-gray-100 bg-white">
              <TwilioDialerKeypad onClose={() => setIsOpen(false)} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
