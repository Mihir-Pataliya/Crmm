import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Upload, CheckCircle2, AlertCircle, FileText, Loader2, Phone, MessageSquare } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { db, collection, query, where, getDocs, addDoc } from '../lib/firebase';
import { toast } from '../lib/toast';

interface Props {
  onClose: () => void;
}

type Tab = 'calls' | 'messages';

const CALLS_COLUMN_MAP: Record<string, string> = {
  'call id': 'callId', 'id': 'callId',
  'date/time': 'timestamp', 'date': 'timestamp', 'timestamp': 'timestamp', 'start time': 'timestamp', 'time': 'timestamp',
  'from': 'phoneNumber', 'caller': 'phoneNumber', 'source': 'phoneNumber',
  'to': 'recipientNumber', 'recipient': 'recipientNumber', 'destination': 'recipientNumber',
  'duration': 'duration', 'talk time': 'duration',
  'status': 'status', 'call status': 'status',
  'recording': 'recordingUrl', 'recording url': 'recordingUrl', 'recording link': 'recordingUrl',
  'notes': 'notes', 'direction': 'direction'
};

const MESSAGES_COLUMN_MAP: Record<string, string> = {
  'message id': 'id', 'id': 'id',
  'date/time': 'timestamp', 'date': 'timestamp', 'timestamp': 'timestamp', 'time': 'timestamp',
  'from': 'sender', 'sender': 'sender',
  'to': 'receiver', 'receiver': 'receiver',
  'message': 'text', 'text': 'text', 'body': 'text', 'content': 'text'
};

export default function ImportTelephonyModal({ onClose }: Props) {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>('calls');
  const [isDragging, setIsDragging] = useState(false);
  const [parsedItems, setParsedItems] = useState<any[]>([]);
  const [fileName, setFileName] = useState('');
  const [importStep, setImportStep] = useState<'upload' | 'preview' | 'done'>('upload');
  const [importing, setImporting] = useState(false);
  const [contacts, setContacts] = useState<any[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  // Fetch CRM contacts once on mount to resolve customer names
  useEffect(() => {
    if (!user) return;
    const loadContacts = async () => {
      try {
        const q = query(collection(db, 'contacts'), where('userId', '==', user.uid));
        const snap = await getDocs(q);
        const list = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        setContacts(list);
      } catch (err) {
        console.error('Failed to pre-fetch contacts for resolving names:', err);
      }
    };
    loadContacts();
  }, [user]);

  // Quote-aware CSV line splitter
  const splitCSVLine = (line: string): string[] => {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        result.push(current.trim().replace(/^"|"$/g, ''));
        current = '';
      } else {
        current += char;
      }
    }
    result.push(current.trim().replace(/^"|"$/g, ''));
    return result;
  };

  // Helper to resolve contact name by phone number
  const resolveName = (phoneNum: string): string => {
    if (!phoneNum) return 'Unknown Contact';
    const cleanNum = phoneNum.replace(/[^\d+]/g, '');
    if (!cleanNum) return 'Unknown Contact';

    const found = contacts.find(c => {
      const cleanC = (c.phone || '').replace(/[^\d+]/g, '');
      return cleanC === cleanNum ||
             (cleanNum.length >= 7 && cleanC.endsWith(cleanNum)) ||
             (cleanC.length >= 7 && cleanNum.endsWith(cleanC));
    });
    return found ? found.name : 'Unknown Contact';
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
  };

  const processFile = (file: File) => {
    if (!file.name.endsWith('.csv')) {
      toast.error('Only CSV format files are supported.');
      return;
    }

    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = e.target?.result as string;
        const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
        if (lines.length < 2) {
          toast.error('The selected CSV file has no records.');
          return;
        }

        const headers = splitCSVLine(lines[0]).map(h => h.toLowerCase());
        const list = [];

        if (tab === 'calls') {
          for (let i = 1; i < lines.length; i++) {
            const values = splitCSVLine(lines[i]);
            const raw: Record<string, string> = {};

            headers.forEach((h, idx) => {
              const mapped = CALLS_COLUMN_MAP[h];
              if (mapped) raw[mapped] = values[idx] || '';
            });

            // Fallbacks
            const phone = raw['phoneNumber'] || raw['recipientNumber'] || 'Unknown';
            const contactName = resolveName(phone);
            const notesVal = raw['notes'] || `Imported past telephony call log. Status: ${raw['status'] || 'Answered'}.`;
            const duration = raw['duration'] || '00:00:00';
            const dateStr = raw['timestamp'] ? new Date(raw['timestamp']).toISOString() : new Date().toISOString();
            const direction = raw['direction'] || (raw['recipientNumber'] ? 'outbound' : 'inbound');

            list.push({
              contactName,
              phoneNumber: phone,
              notes: notesVal,
              duration,
              timestamp: dateStr,
              direction: direction.toLowerCase(),
              recordingUrl: raw['recordingUrl'] || ''
            });
          }
        } else {
          // Messages CSV
          for (let i = 1; i < lines.length; i++) {
            const values = splitCSVLine(lines[i]);
            const raw: Record<string, string> = {};

            headers.forEach((h, idx) => {
              const mapped = MESSAGES_COLUMN_MAP[h];
              if (mapped) raw[mapped] = values[idx] || '';
            });

            const sender = raw['sender'] || '';
            const receiver = raw['receiver'] || '';
            const isOutbound = sender.length <= 5 || sender.toLowerCase() === 'system' || receiver.length > 5;
            const phone = isOutbound ? receiver : sender;
            const contactName = resolveName(phone);
            const textVal = raw['text'] || '';
            const dateStr = raw['timestamp'] ? new Date(raw['timestamp']).toISOString() : new Date().toISOString();

            if (textVal) {
              list.push({
                id: raw['id'] || `msg_imported_${Date.now()}_${i}`,
                text: textVal,
                phoneNumber: phone,
                contactName,
                direction: isOutbound ? 'outbound' : 'inbound',
                timestamp: dateStr
              });
            }
          }
        }

        if (list.length === 0) {
          toast.error('Could not parse any records. Ensure the headers are correct.');
          return;
        }

        setParsedItems(list);
        setImportStep('preview');
      } catch (err: any) {
        toast.error('CSV Parsing Error: ' + err.message);
      }
    };
    reader.readAsText(file);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) processFile(file);
  };

  const handleImport = async () => {
    if (!user || parsedItems.length === 0) return;
    setImporting(true);

    try {
      const collectionName = tab === 'calls' ? 'call_logs' : 'messages';
      
      // Perform batched writing or sequential writes
      for (const item of parsedItems) {
        await addDoc(collection(db, collectionName), {
          ...item,
          userId: user.uid
        });
      }

      // If call log records were synced, write summary to activity feed
      await addDoc(collection(db, 'activities'), {
        type: tab === 'calls' ? 'call' : 'message',
        description: `Imported ${parsedItems.length} past telephony ${tab === 'calls' ? 'call history logs' : 'message chat threads'} via CSV.`,
        timestamp: new Date().toISOString(),
        userId: user.uid
      });

      toast.success(`Successfully imported ${parsedItems.length} historical records!`);
      setImportStep('done');
    } catch (err: any) {
      toast.error('Import failed: ' + err.message);
    } finally {
      setImporting(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div 
      className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[9999] p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !importing) onClose();
      }}
    >
      <div 
        className="bg-white rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden animate-in fade-in zoom-in-95 duration-200 relative z-10"
        onClick={(e) => e.stopPropagation()}
      >
        
        {/* Header */}
        <div className="px-6 py-5 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-orange-50 to-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-500 text-white flex items-center justify-center shadow-md">
              <Upload size={20} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">Import Past Telephony History</h2>
              <p className="text-xs text-gray-500">Sync historical call logs, chat transcripts, and recordings</p>
            </div>
          </div>
          <button onClick={onClose} disabled={importing} className="p-2 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100 disabled:opacity-50">
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 max-h-[70vh] overflow-y-auto">
          
          {importStep === 'upload' && (
            <div className="space-y-6">
              
              {/* Tab selector */}
              <div className="flex bg-gray-100 p-1 rounded-xl">
                <button
                  onClick={() => setTab('calls')}
                  className={`flex-1 py-2 text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 transition-all ${
                    tab === 'calls' ? 'bg-white text-orange-600 shadow' : 'text-gray-500 hover:text-gray-800'
                  }`}
                >
                  <Phone size={14} /> Call Logs Report
                </button>
                <button
                  onClick={() => setTab('messages')}
                  className={`flex-1 py-2 text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 transition-all ${
                    tab === 'messages' ? 'bg-white text-orange-600 shadow' : 'text-gray-500 hover:text-gray-800'
                  }`}
                >
                  <MessageSquare size={14} /> SMS & Chats Report
                </button>
              </div>

              {/* Upload Box */}
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all flex flex-col items-center justify-center ${
                  isDragging
                    ? 'border-orange-500 bg-orange-50/30'
                    : 'border-gray-300 hover:border-orange-400 hover:bg-gray-50/50'
                }`}
              >
                <input
                  type="file"
                  ref={fileRef}
                  onChange={handleFileChange}
                  accept=".csv"
                  className="hidden"
                />
                <div className="w-12 h-12 rounded-xl bg-orange-50 text-orange-500 flex items-center justify-center mb-4">
                  <Upload size={24} />
                </div>
                <h3 className="font-bold text-sm text-gray-800">
                  Drag & Drop {tab === 'calls' ? 'Call Logs' : 'Messages'} CSV file
                </h3>
                <p className="text-xs text-gray-400 mt-1">or click to browse from files</p>
                
                <span className="text-[10px] text-gray-400 bg-gray-100 border border-gray-200 px-2 py-0.5 rounded-full mt-4 font-mono font-bold">
                  CSV format only
                </span>
              </div>

              {/* Format Hints */}
              <div className="bg-gray-50 border border-gray-100 rounded-xl p-4 text-xs text-gray-500 space-y-2">
                <p className="font-bold text-gray-700 flex items-center gap-1">
                  <FileText size={12} className="text-orange-500" />
                  Expected CSV Column Headers:
                </p>
                {tab === 'calls' ? (
                  <p className="font-mono text-[10px] bg-white border border-gray-200 p-2 rounded text-gray-600">
                    Date/Time, From (Caller), To (Recipient), Duration, Status, Recording Link
                  </p>
                ) : (
                  <p className="font-mono text-[10px] bg-white border border-gray-200 p-2 rounded text-gray-600">
                    Date/Time, From (Sender), To (Receiver), Message/Body
                  </p>
                )}
                <p className="text-[10px] leading-relaxed">
                  💡 <em>You can export these CSV tables from your telephony provider. Contact numbers will be matched automatically to active CRM profiles.</em>
                </p>
              </div>

            </div>
          )}

          {importStep === 'preview' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <div>
                  <h3 className="font-bold text-sm text-gray-800">CSV Preview ({fileName})</h3>
                  <p className="text-xs text-gray-400">Found {parsedItems.length} records to import</p>
                </div>
                <button
                  onClick={() => {
                    setParsedItems([]);
                    setImportStep('upload');
                  }}
                  className="text-xs font-bold text-gray-500 hover:text-gray-800"
                >
                  Change File
                </button>
              </div>

              {/* Items scroll list */}
              <div className="max-h-64 overflow-y-auto border border-gray-200 rounded-xl divide-y divide-gray-100 text-xs">
                {parsedItems.slice(0, 10).map((item, idx) => (
                  <div key={idx} className="p-3 bg-gray-50/50 flex flex-col gap-1">
                    <div className="flex justify-between font-bold text-gray-900">
                      <span>{item.contactName || 'Unknown Caller'}</span>
                      <span className="font-mono font-medium text-gray-500">{item.phoneNumber}</span>
                    </div>
                    <div className="flex justify-between text-gray-400 text-[10px]">
                      <span>{new Date(item.timestamp).toLocaleString()}</span>
                      {tab === 'calls' ? (
                        <span>Duration: {item.duration} · Dir: {item.direction}</span>
                      ) : (
                        <span className="capitalize">{item.direction}</span>
                      )}
                    </div>
                    <p className="text-gray-500 italic mt-0.5 text-[11px] truncate">
                      "{tab === 'calls' ? item.notes : item.text}"
                    </p>
                  </div>
                ))}
                {parsedItems.length > 10 && (
                  <div className="p-3 text-center text-gray-400 text-[11px] bg-gray-50">
                    ...and {parsedItems.length - 10} more records
                  </div>
                )}
              </div>

              <div className="bg-orange-50 border border-orange-100 rounded-xl p-4 flex gap-3 text-orange-900 text-xs leading-relaxed">
                <AlertCircle size={18} className="text-orange-500 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Ready to Sync</p>
                  <p className="mt-0.5">
                    Click "Import Logs" to store these records permanently. Past recordings will play back automatically if valid URLs are present in the CSV data.
                  </p>
                </div>
              </div>
            </div>
          )}

          {importStep === 'done' && (
            <div className="py-8 text-center space-y-4">
              <div className="w-16 h-16 bg-green-50 text-green-500 rounded-full flex items-center justify-center mx-auto border border-green-100 shadow-inner">
                <CheckCircle2 size={32} />
              </div>
              <div className="space-y-1">
                <h3 className="font-bold text-lg text-gray-900">Sync Complete!</h3>
                <p className="text-xs text-gray-500">
                  Successfully imported {parsedItems.length} records into your CRM telephony logs.
                </p>
              </div>
            </div>
          )}

        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3">
          {importStep !== 'done' ? (
            <>
              <button
                onClick={onClose}
                disabled={importing}
                className="px-4 py-2 text-xs font-bold text-gray-500 hover:text-gray-700 bg-white border border-gray-200 rounded-lg disabled:opacity-50"
              >
                Cancel
              </button>
              {importStep === 'preview' && (
                <button
                  onClick={handleImport}
                  disabled={importing}
                  className="px-5 py-2 text-xs font-bold text-white bg-orange-500 hover:bg-orange-600 rounded-lg shadow flex items-center gap-1.5"
                >
                  {importing && <Loader2 size={12} className="animate-spin" />}
                  Import Logs
                </button>
              )}
            </>
          ) : (
            <button
              onClick={onClose}
              className="px-5 py-2 text-xs font-bold text-white bg-orange-500 hover:bg-orange-600 rounded-lg shadow"
            >
              Close
            </button>
          )}
        </div>

      </div>
    </div>,
    document.body
  );
}
