import { useState, useEffect, useMemo, useRef } from 'react';
import { Phone, Delete, User, Clock, Trash2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useDialer } from '../contexts/DialerContext';
import { db, collection, query, where, onSnapshot } from '../lib/firebase';
import OutboundCallModal from './OutboundCallModal';

interface Contact {
  id: string;
  name: string;
  phone: string;
  company?: string;
  email?: string;
}

interface TwilioDialerKeypadProps {
  onClose?: () => void;
}

const dtmfFrequencies: Record<string, [number, number]> = {
  '1': [1209, 697], '2': [1336, 697], '3': [1477, 697],
  '4': [1209, 770], '5': [1336, 770], '6': [1477, 770],
  '7': [1209, 852], '8': [1336, 852], '9': [1477, 852],
  '*': [1209, 941], '0': [1336, 941], '#': [1477, 941]
};

let audioCtx: AudioContext | null = null;

function playDTMF(key: string) {
  if (!dtmfFrequencies[key]) return;
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    const [f1, f2] = dtmfFrequencies[key];
    const osc1 = audioCtx.createOscillator();
    const osc2 = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();

    osc1.frequency.value = f1;
    osc2.frequency.value = f2;

    osc1.connect(gainNode);
    osc2.connect(gainNode);
    gainNode.connect(audioCtx.destination);

    gainNode.gain.setValueAtTime(0, audioCtx.currentTime);
    gainNode.gain.linearRampToValueAtTime(0.1, audioCtx.currentTime + 0.005);
    gainNode.gain.setValueAtTime(0.1, audioCtx.currentTime + 0.03);
    gainNode.gain.linearRampToValueAtTime(0, audioCtx.currentTime + 0.05);

    osc1.start(audioCtx.currentTime);
    osc2.start(audioCtx.currentTime);
    osc1.stop(audioCtx.currentTime + 0.05);
    osc2.stop(audioCtx.currentTime + 0.05);
  } catch (e) {
    console.error('Audio play failed', e);
  }
}

export default function TwilioDialerKeypad({ onClose }: TwilioDialerKeypadProps = {}) {
  const { user } = useAuth();
  const [phoneNumber, setPhoneNumber] = useState('');
  const [showCallModal, setShowCallModal] = useState(false);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [recentDials, setRecentDials] = useState<string[]>([]);

  useEffect(() => {
    if (!user) return;
    try {
      const saved = localStorage.getItem(`crm_recent_dials_${user.uid}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        const timer = setTimeout(() => {
          setRecentDials(parsed);
        }, 0);
        return () => clearTimeout(timer);
      }
    } catch {
      const timer = setTimeout(() => {
        setRecentDials([]);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [user]);

  // 1. Fetch CRM contacts for dynamic lookups
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'contacts'), where('userId', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map(doc => ({
        id: doc.id,
        name: doc.data().name || '',
        phone: doc.data().phone || '',
        company: doc.data().company || '',
        email: doc.data().email || ''
      }));
      setContacts(list);
    });
    return () => unsubscribe();
  }, [user]);

  // 2. Perform live profile lookup
  const resolvedContact = useMemo(() => {
    if (!phoneNumber.trim()) return null;
    const cleanNum = phoneNumber.replace(/[^\d+]/g, '');
    if (cleanNum.length < 3) return null; // Only search for 3+ digits

    return contacts.find(c => {
      const cleanContactPhone = c.phone.replace(/[^\d+]/g, '');
      if (!cleanContactPhone) return false;
      return cleanContactPhone === cleanNum ||
             (cleanNum.length >= 7 && cleanContactPhone.endsWith(cleanNum)) ||
             (cleanContactPhone.length >= 7 && cleanNum.endsWith(cleanContactPhone));
    });
  }, [phoneNumber, contacts]);

  const { openDialer, status, activeTwilioCall } = useDialer();

  // 3. Dial Outbound action — immediately places the call via Twilio Softphone
  const handleDial = () => {
    if (!phoneNumber.trim() || !user) return;
    // Don't re-dial if already on an active call
    if (status === 'active' || status === 'ringing' || activeTwilioCall) return;

    const dialNum = phoneNumber.trim();
    // Save to recents (limit to 5, deduplicated)
    const updatedRecents = [dialNum, ...recentDials.filter(n => n !== dialNum)].slice(0, 5);
    setRecentDials(updatedRecents);
    localStorage.setItem(`crm_recent_dials_${user.uid}`, JSON.stringify(updatedRecents));
    
    // Close popover and trigger active call
    if (onClose) onClose();
    openDialer(dialNum, resolvedContact?.name || dialNum, 'outbound', 'ringing');
  };

  const handleKeyPress = (char: string) => {
    playDTMF(char);
    setPhoneNumber(prev => prev + char);
  };

  const handleBackspace = () => {
    setPhoneNumber(prev => prev.slice(0, -1));
  };

  const handleClear = () => {
    setPhoneNumber('');
  };

  const handleDeleteRecent = (numToDelete: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!user) return;
    const updated = recentDials.filter(n => n !== numToDelete);
    setRecentDials(updated);
    localStorage.setItem(`crm_recent_dials_${user.uid}`, JSON.stringify(updated));
  };

  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Auto-focus input on mount
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 50);
    return () => clearTimeout(timer);
  }, []);

  // Keyboard support listener: strictly disabled during active/ringing calls
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 1. NEVER intercept keys when an active call is ongoing
      if (status === 'active' || status === 'ringing' || activeTwilioCall) {
        return;
      }

      const isOurInput = document.activeElement === inputRef.current;
      
      // 2. If user is focused inside another input/textarea/form, do not intercept
      if (!isOurInput && (
        document.activeElement?.tagName === 'INPUT' || 
        document.activeElement?.tagName === 'TEXTAREA' ||
        document.activeElement?.getAttribute('contenteditable') === 'true'
      )) {
        return;
      }
      
      // 3. Only handle Enter when our input is active
      if (e.key === 'Enter') {
        if (isOurInput && phoneNumber.trim().length >= 3) {
          e.preventDefault();
          handleDial();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [phoneNumber, resolvedContact, recentDials, status, activeTwilioCall]);

  const keys = [
    { num: '1', sub: ' ' },
    { num: '2', sub: 'A B C' },
    { num: '3', sub: 'D E F' },
    { num: '4', sub: 'G H I' },
    { num: '5', sub: 'J K L' },
    { num: '6', sub: 'M N O' },
    { num: '7', sub: 'P Q R S' },
    { num: '8', sub: 'T U V' },
    { num: '9', sub: 'W X Y Z' },
    { num: '*', sub: ' ' },
    { num: '0', sub: '+' },
    { num: '#', sub: ' ' },
  ];

  return (
    <>
    <div className="bg-[#071228] rounded-3xl border border-slate-800 shadow-2xl p-6 space-y-5 flex flex-col hover:scale-[1.002] transition-all duration-300 text-slate-100 relative overflow-hidden select-none">
      {/* ── Ambient glow ── */}
      <div style={{
        position: 'absolute', top: -50, left: -50, width: 180, height: 180,
        background: 'radial-gradient(circle, rgba(249,115,22,0.08) 0%, transparent 70%)',
        pointerEvents: 'none', borderRadius: '50%'
      }} />
      <div style={{
        position: 'absolute', bottom: -50, right: -50, width: 180, height: 180,
        background: 'radial-gradient(circle, rgba(99,130,255,0.06) 0%, transparent 70%)',
        pointerEvents: 'none', borderRadius: '50%'
      }} />

      <div className="flex justify-between items-center pb-3 border-b border-slate-800/60 relative z-10">
        <div className="flex items-center gap-2">
          {/* Minimalist Phone status indicator */}
          <div className="relative flex items-center justify-center w-5 h-5 rounded-lg bg-orange-500/10 border border-orange-500/20">
            <Phone className="text-orange-500" size={11} fill="currentColor" />
          </div>
          <div className="flex items-center gap-1.5 ml-0.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
              Active Line
            </span>
          </div>
        </div>
        {onClose && (
          <button
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-all cursor-pointer"
            title="Close Dialer"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {/* Display Screen */}
      <div className="space-y-2 relative z-10">
        <div className="relative flex items-center bg-slate-950/40 border border-slate-800/50 rounded-2xl p-2.5 min-h-[68px] backdrop-blur-md focus-within:border-orange-500/30 focus-within:ring-2 focus-within:ring-orange-500/5 transition-all">
          <input
            ref={inputRef}
            type="text"
            value={phoneNumber}
            onChange={(e) => setPhoneNumber(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleDial();
              }
            }}
            autoFocus
            placeholder="Enter phone number..."
            style={{
              fontSize: phoneNumber.length > 15 ? '15px' : phoneNumber.length > 11 ? '20px' : '26px',
              transition: 'font-size 0.15s ease',
              textShadow: phoneNumber ? '0 0 8px rgba(249,115,22,0.85), 0 0 16px rgba(249,115,22,0.45)' : 'none',
              color: phoneNumber ? '#ffedd5' : '#ffffff',
            }}
            className="w-full bg-transparent border-none text-white font-mono font-extrabold tracking-wide focus:outline-none pr-10 text-center placeholder:text-slate-650"
          />
          {phoneNumber && (
            <button
              onClick={handleBackspace}
              className="absolute right-3 p-1.5 text-slate-400 hover:text-orange-400 rounded-lg hover:bg-slate-800/50 transition-colors cursor-pointer"
              title="Backspace"
            >
              <Delete size={18} />
            </button>
          )}
        </div>

        {/* Live Caller lookup */}
        {resolvedContact ? (
          <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-xl p-2.5 flex items-center gap-3 animate-in fade-in slide-in-from-top-1 duration-200 select-none">
            <div className="w-7 h-7 rounded-lg bg-emerald-500 text-white flex items-center justify-center flex-shrink-0 font-bold text-xs">
              {resolvedContact.name.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-200 truncate flex items-center gap-1">
                <User size={10} className="text-emerald-400" />
                {resolvedContact.name}
              </p>
              <p className="text-[10px] text-slate-400 truncate">
                {resolvedContact.company ? resolvedContact.company : 'CRM Contact'}
              </p>
            </div>
          </div>
        ) : phoneNumber.trim() ? (
          <div className="bg-slate-900/40 border border-slate-800/40 rounded-xl p-2.5 flex items-center gap-3 select-none">
            <div className="w-7 h-7 rounded-lg bg-slate-800 text-slate-400 flex items-center justify-center flex-shrink-0 font-bold text-xs border border-slate-700/30">
              ?
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-300 truncate">Unknown Number</p>
              <p className="text-[10px] text-slate-500">Not found in CRM Contacts list</p>
            </div>
          </div>
        ) : null}
      </div>

      {/* Grid Keypad */}
      <div className="grid grid-cols-3 gap-y-3.5 gap-x-4 max-w-[210px] mx-auto w-full relative z-10 justify-items-center">
        {keys.map((k) => (
          <button
            key={k.num}
            onClick={() => handleKeyPress(k.num)}
            className="w-12 h-12 rounded-full bg-slate-900/40 hover:bg-slate-800/80 active:bg-orange-500/10 border border-slate-800/80 hover:border-slate-700/80 active:border-orange-500/30 text-slate-200 hover:text-white flex flex-col items-center justify-center select-none active:scale-90 transition-all duration-150 shadow-sm cursor-pointer group"
          >
            <span className="text-[17px] font-bold group-hover:text-orange-400 transition-colors leading-none">{k.num}</span>
            <span className="text-[7.5px] font-bold text-slate-500 tracking-wider uppercase mt-0.5 leading-none">{k.sub}</span>
          </button>
        ))}
      </div>

      {/* Call Actions */}
      <div className="flex gap-2.5 relative z-10 pt-1">
        {phoneNumber && (
          <button
            onClick={handleClear}
            className="px-4 py-3.5 border border-slate-850 hover:border-slate-700 bg-slate-900/40 hover:bg-slate-800/40 text-slate-400 hover:text-slate-200 rounded-2xl text-xs font-bold transition-all active:scale-[0.97] cursor-pointer"
          >
            Clear
          </button>
        )}
        <button
          onClick={handleDial}
          disabled={!phoneNumber.trim()}
          className="flex-1 flex items-center justify-center gap-2 bg-gradient-to-r from-emerald-500 to-teal-600 disabled:from-slate-800 disabled:to-slate-850 disabled:border-slate-800 text-white font-bold py-3.5 rounded-2xl shadow-lg shadow-emerald-500/10 hover:shadow-emerald-500/20 active:scale-[0.97] transition-all disabled:opacity-40 disabled:cursor-not-allowed text-xs cursor-pointer border border-emerald-400/10"
        >
          <Phone size={14} fill="currentColor" />
          Call
        </button>
      </div>

      {/* Recent Dials list */}
      {recentDials.length > 0 && (
        <div className="space-y-2.5 pt-4 border-t border-slate-800/60 relative z-10">
          <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1 select-none">
            <Clock size={10} className="text-slate-500" />
            Recent Calls
          </p>
          <div className="space-y-1.5 max-h-[140px] overflow-y-auto custom-scrollbar pr-0.5">
            {recentDials.map((num, i) => {
              const matched = contacts.find(c => c.phone.replace(/[^\d+]/g, '') === num.replace(/[^\d+]/g, ''));
              return (
                <div
                  key={i}
                  onClick={() => setPhoneNumber(num)}
                  className="flex items-center justify-between p-2 bg-slate-900/20 hover:bg-slate-900/60 border border-slate-800/40 hover:border-slate-700/40 rounded-xl cursor-pointer text-xs group transition-all"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-slate-300 truncate group-hover:text-orange-400 transition-colors">
                      {matched ? matched.name : num}
                    </p>
                    {matched && (
                      <p className="text-[9px] text-slate-500 font-mono mt-0.5 truncate">{num}</p>
                    )}
                  </div>
                  <button
                    onClick={(e) => handleDeleteRecent(num, e)}
                    className="p-1 text-slate-500 hover:text-red-400 hover:bg-slate-800 rounded transition-colors cursor-pointer"
                    title="Remove"
                  >
                    <Trash2 size={10} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
    {/* Line picker modal */}
    {showCallModal && phoneNumber.trim() && (
      <OutboundCallModal
        toNumber={phoneNumber.trim()}
        toName={resolvedContact?.name}
        onClose={() => setShowCallModal(false)}
      />
    )}
    </>
  );
}
