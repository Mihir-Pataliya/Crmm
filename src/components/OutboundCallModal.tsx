import { Phone, X, ShieldAlert } from 'lucide-react';
import { useDialer } from '../contexts/DialerContext';
import { useAuth } from '../contexts/AuthContext';
import { toast } from '../lib/toast';
import { logActivity } from '../lib/activityTracker';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { TEAM_CONFIG } from '../config/teamConfig';
import { useState, useEffect } from 'react';
import { db, doc, getDoc, collection, addDoc } from '../lib/firebase';

interface Props {
  toNumber: string;
  toName?: string;
  onClose: () => void;
}

export default function OutboundCallModal({ toNumber, toName, onClose }: Props) {
  useEscapeKey(onClose);
  const { openDialer } = useDialer();
  const { user } = useAuth();

  const [senderNumber, setSenderNumber] = useState<string | null>(null);
  const [senderName, setSenderName] = useState<string>('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    const fetchUserData = async () => {
      try {
        const docRef = doc(db, 'users', user.uid);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
          const data = docSnap.data();
          setSenderNumber(data.assignedNumber || null);
          setSenderName(data.name || user.email?.split('@')[0] || 'User');
        } else {
          // Fallback to team config if database doc doesn't exist
          const config = TEAM_CONFIG[user.email || ''];
          if (config) {
            setSenderNumber(config.assignedNumber);
            setSenderName(config.name);
          }
        }
      } catch (err) {
        console.error('Error loading user details in OutboundCallModal:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchUserData();
  }, [user]);

  const doCall = () => {
    if (!senderNumber) return;

    openDialer(toNumber, toName || toNumber, 'outbound', 'ringing');
    toast.success(`Calling ${toName || toNumber} from ${senderNumber}`);
    logActivity('call_made', `Called ${toName || toNumber}`);
    onClose();
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !loading && senderNumber) {
        e.preventDefault();
        doCall();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [loading, senderNumber, toNumber, toName]);

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[999] flex items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden my-auto animate-in zoom-in-95 fade-in duration-200" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-orange-500 to-orange-600 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center">
              <Phone size={18} className="text-white" fill="white" />
            </div>
            <div>
              <p className="text-white font-bold text-sm">{toName || toNumber}</p>
              <p className="text-orange-100 text-xs font-mono">{toNumber}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 text-white/70 hover:text-white hover:bg-white/20 rounded-lg transition-colors">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center p-6 text-center space-y-3">
              <div className="w-8 h-8 border-4 border-orange-500/30 border-t-orange-500 rounded-full animate-spin" />
              <p className="text-xs text-gray-500">Checking authorization...</p>
            </div>
          ) : !senderNumber ? (
            <div className="flex flex-col items-center justify-center p-6 text-center space-y-3">
              <ShieldAlert size={32} className="text-red-500" />
              <div>
                <p className="font-bold text-gray-900">Access Denied</p>
                <p className="text-sm text-red-600 font-bold mt-1">No phone number assigned</p>
                <p className="text-xs text-gray-500 mt-2">Your account is not authorized to make outbound calls. Please contact an administrator to assign a phone number.</p>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 p-3 bg-orange-50 border border-orange-200 rounded-xl">
                <div className="w-9 h-9 rounded-full bg-orange-500 text-white flex items-center justify-center font-bold text-sm flex-shrink-0">
                  {senderName.charAt(0).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-gray-900">{senderName}</p>
                  <p className="text-xs text-gray-500 font-mono">
                    {senderNumber}
                  </p>
                </div>
                <span className="text-[10px] bg-orange-200 text-orange-700 px-2 py-0.5 rounded-full font-bold flex-shrink-0">
                  Your Line
                </span>
              </div>

              <p className="text-sm font-bold text-orange-600 text-center">
                You are calling from: <br/><span className="text-lg">{senderNumber}</span>
              </p>
              <p className="text-xs text-gray-400 text-center">
                Direct phone line will be used
              </p>

              <button
                onClick={doCall}
                className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white font-bold py-3.5 rounded-xl text-sm shadow-lg shadow-orange-500/25 active:scale-95 transition-all"
              >
                <Phone size={18} />
                Confirm & Call
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
