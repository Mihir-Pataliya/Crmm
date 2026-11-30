import { useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X, Upload, Mail, CheckCircle2, AlertCircle, ChevronRight, FileText, Loader2 } from 'lucide-react';
import { db, collection, addDoc, query, where, getDocs } from '../lib/firebase';
import { toast } from '../lib/toast';
import { useAuth } from '../contexts/AuthContext';
import { useEscapeKey } from '../hooks/useEscapeKey';

interface ImportContactsModalProps {
  onClose: () => void;
}

type Tab = 'csv' | 'gmail' | 'outlook';

interface ParsedContact {
  name: string;
  email: string;
  phone: string;
  company: string;
  role: string;
}

const CSV_COLUMN_MAP: Record<string, string> = {
  'name': 'name', 'full name': 'name', 'fullname': 'name', 'contact name': 'name', '*contactname': 'name', 'contactname': 'name',
  'first name': '_firstName', 'firstname': '_firstName', 'lastname': '_lastName', 'last name': '_lastName',
  'email': 'email', 'email address': 'email', 'emailaddress': 'email', 'e-mail': 'email',
  'phone': 'phone', 'phone number': 'phone', 'phonenumber': 'phone', 'mobile': 'phone', 'mobilenumber': 'phone', 'tel': 'phone',
  'company': 'company', 'organization': 'company', 'org': 'company', 'company name': 'company', 'companyname': 'company',
  'title': 'role', 'job title': 'role', 'role': 'role', 'position': 'role',
};

function parseCSV(text: string): ParsedContact[] {
  const lines = text.trim().split('\n').filter(l => l.trim());
  if (lines.length < 2) return [];

  const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, '').toLowerCase());
  const contacts: ParsedContact[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = lines[i].split(',').map(v => v.trim().replace(/^"|"$/g, ''));
    const raw: Record<string, string> = {};

    headers.forEach((h, idx) => {
      const mapped = CSV_COLUMN_MAP[h];
      if (mapped) raw[mapped] = values[idx] || '';
    });

    const firstName = raw['_firstName'] || '';
    const lastName = raw['_lastName'] || '';
    const name = raw['name'] || `${firstName} ${lastName}`.trim();

    if (name || raw['email'] || raw['company']) {
      contacts.push({
        name: name || raw['company'] || 'Unknown',
        email: raw['email'] || '',
        phone: raw['phone'] || '',
        company: raw['company'] || '',
        role: raw['role'] || '',
      });
    }
  }
  return contacts;
}

export default function ImportContactsModal({ onClose }: ImportContactsModalProps) {
  useEscapeKey(onClose);
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>('csv');
  const [isDragging, setIsDragging] = useState(false);
  const [parsedContacts, setParsedContacts] = useState<ParsedContact[]>([]);
  const [fileName, setFileName] = useState('');
  const [importStep, setImportStep] = useState<'upload' | 'preview' | 'done'>('upload');
  const [importing, setImporting] = useState(false);
  const [importedCount, setImportedCount] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleFile = useCallback((file: File) => {
    if (!file.name.endsWith('.csv')) {
      toast.error('Please upload a .csv file');
      return;
    }
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result as string;
      const contacts = parseCSV(text);
      if (contacts.length === 0) {
        toast.error('No valid contacts found in CSV. Check column headers.');
        return;
      }
      setParsedContacts(contacts);
      setImportStep('preview');
    };
    reader.readAsText(file);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }, [handleFile]);

  const handleImport = async () => {
    setImporting(true);
    let count = 0;
    try {
      for (const contact of parsedContacts) {
        const initials = contact.name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2) || '??';
        await addDoc(collection(db, 'contacts'), {
          ...contact,
          initials,
          userId: user?.uid || null,
          createdAt: new Date().toISOString(),
          source: `CSV: ${fileName}`,
        });
        count++;
      }
      setImportedCount(count);
      setImportStep('done');
      toast.success(`Imported ${count} contacts!`);
    } catch (err) {
      console.error(err);
      toast.error('Import failed. Please try again.');
    } finally {
      setImporting(false);
    }
  };

  const downloadSampleCSV = () => {
    const sample = `name,email,phone,company,role\nJane Doe,jane@example.com,+1 555-0100,Acme Corp,CEO\nJohn Smith,john@company.io,+1 555-0200,TechCorp,CTO\nSarah Johnson,sarah@startup.com,+1 555-0300,StartupXYZ,VP Sales`;
    const blob = new Blob([sample], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_contacts.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return createPortal(
    <div className="fixed inset-0 bg-black/40 backdrop-blur-md flex items-center justify-center z-50 p-4 transition-all" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.12)] border border-white/20 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
        
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/50 flex-shrink-0">
          <div>
            <h2 className="text-xl font-bold text-gray-900 tracking-tight">Import Contacts</h2>
            <p className="text-sm text-gray-500 mt-1">Upload a CSV or connect your email to sync contacts</p>
          </div>
          <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-900 rounded-full hover:bg-gray-100 transition-colors">
            <X size={20} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-100 flex-shrink-0">
          {[
            { id: 'csv' as Tab, label: 'CSV Upload', icon: FileText },
            { id: 'gmail' as Tab, label: 'Gmail', icon: Mail },
            { id: 'outlook' as Tab, label: 'Outlook', icon: Mail },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex items-center gap-2 px-6 py-4 text-sm font-semibold border-b-2 transition-colors ${
                tab === id
                  ? 'border-[var(--color-primary)] text-[var(--color-primary)]'
                  : 'border-transparent text-gray-400 hover:text-gray-700 hover:bg-gray-50'
              }`}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6">

          {/* ── CSV TAB ── */}
          {tab === 'csv' && (
            <div className="space-y-5">
              {importStep === 'upload' && (
                <>
                  {/* Drop zone */}
                  <div
                    onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={handleDrop}
                    onClick={() => fileRef.current?.click()}
                    className={`border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-all ${
                      isDragging
                        ? 'border-[var(--color-primary)] bg-orange-50'
                        : 'border-gray-200 hover:border-[var(--color-primary)] hover:bg-gray-50'
                    }`}
                  >
                    <Upload size={36} className={`mx-auto mb-3 ${isDragging ? 'text-[var(--color-primary)]' : 'text-gray-400'}`} />
                    <p className="font-bold text-gray-700">Drop your CSV file here</p>
                    <p className="text-sm text-gray-500 mt-1">or click to browse</p>
                    <p className="text-xs text-gray-400 mt-3">Supports: .csv files up to 10MB</p>
                    <input
                      ref={fileRef}
                      type="file"
                      accept=".csv"
                      className="hidden"
                      onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
                    />
                  </div>

                  {/* Column mapping info */}
                  <div className="bg-blue-50 rounded-xl p-4 border border-blue-100">
                    <p className="text-sm font-bold text-blue-800 mb-2">📋 Supported Column Names</p>
                    <div className="grid grid-cols-2 gap-1 text-xs text-blue-700">
                      <span>• <b>Name:</b> name, full name, contact name</span>
                      <span>• <b>Email:</b> email, email address, e-mail</span>
                      <span>• <b>Phone:</b> phone, mobile, tel</span>
                      <span>• <b>Company:</b> company, organization</span>
                      <span>• <b>Title:</b> title, job title, role</span>
                      <span>• <b>Split:</b> first name + last name</span>
                    </div>
                  </div>

                  <button
                    onClick={downloadSampleCSV}
                    className="text-sm text-[var(--color-primary)] font-bold hover:underline flex items-center gap-1"
                  >
                    ↓ Download sample CSV template
                  </button>
                </>
              )}

              {importStep === 'preview' && (
                <>
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-bold text-gray-900">Preview — {parsedContacts.length} contacts found</p>
                      <p className="text-sm text-gray-500">from <span className="font-medium">{fileName}</span></p>
                    </div>
                    <button
                      onClick={() => { setImportStep('upload'); setParsedContacts([]); setFileName(''); }}
                      className="text-sm text-gray-500 hover:text-gray-700 underline"
                    >
                      Change file
                    </button>
                  </div>

                  {/* Preview table */}
                  <div className="border border-gray-200 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto max-h-64">
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50 border-b border-gray-200">
                          <tr>
                            {['Name', 'Email', 'Phone', 'Company', 'Title'].map(h => (
                              <th key={h} className="px-4 py-3 text-left font-bold text-gray-600 text-xs uppercase tracking-wide">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {parsedContacts.slice(0, 50).map((c, i) => (
                            <tr key={i} className={i % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'}>
                              <td className="px-4 py-2.5 font-medium text-gray-900">{c.name}</td>
                              <td className="px-4 py-2.5 text-gray-600">{c.email || '—'}</td>
                              <td className="px-4 py-2.5 text-gray-600">{c.phone || '—'}</td>
                              <td className="px-4 py-2.5 text-gray-600">{c.company || '—'}</td>
                              <td className="px-4 py-2.5 text-gray-600">{c.role || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {parsedContacts.length > 50 && (
                      <div className="px-4 py-2 bg-gray-50 border-t border-gray-200 text-xs text-gray-500 text-center">
                        Showing 50 of {parsedContacts.length} contacts. All will be imported.
                      </div>
                    )}
                  </div>
                </>
              )}

              {importStep === 'done' && (
                <div className="text-center py-10">
                  <CheckCircle2 size={56} className="text-green-500 mx-auto mb-4" />
                  <h3 className="text-xl font-bold text-gray-900">Import Complete!</h3>
                  <p className="text-gray-500 mt-2">{importedCount} contacts have been added to your CRM.</p>
                  <button
                    onClick={onClose}
                    className="mt-6 bg-[var(--color-primary)] text-white px-8 py-2.5 rounded-lg font-bold hover:bg-orange-700 transition-colors active:scale-95"
                  >
                    View Contacts
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ── GMAIL TAB ── */}
          {tab === 'gmail' && (
            <div className="space-y-5">
              <div className="flex items-center gap-4 p-4 bg-red-50 border border-red-100 rounded-xl">
                <div className="w-12 h-12 bg-white rounded-full flex items-center justify-center shadow-sm flex-shrink-0">
                  <svg viewBox="0 0 48 48" className="w-7 h-7"><path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"/><path fill="#FF3D00" d="m6.306 14.691 6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"/><path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0 1 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"/><path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"/></svg>
                </div>
                <div>
                  <p className="font-bold text-gray-900">Connect Google / Gmail</p>
                  <p className="text-sm text-gray-600 mt-0.5">Sync contacts from your Google account automatically</p>
                </div>
              </div>

              <div className="space-y-3">
                <p className="text-sm font-bold text-gray-700">What gets imported:</p>
                {['All contacts from Google Contacts', 'Name, email, phone, company & title', 'Auto-syncs every 24 hours', 'Deduplication — no duplicate contacts'].map(item => (
                  <div key={item} className="flex items-center gap-2 text-sm text-gray-600">
                    <CheckCircle2 size={16} className="text-green-500 flex-shrink-0" />
                    {item}
                  </div>
                ))}
              </div>

              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex gap-3">
                <AlertCircle size={18} className="text-amber-600 flex-shrink-0 mt-0.5" />
                <div className="text-sm text-amber-800">
                  <p className="font-bold">Setup Required</p>
                  <p className="mt-1">To enable Gmail sync, add your <code className="bg-amber-100 px-1 rounded">VITE_GOOGLE_CLIENT_ID</code> to your <code className="bg-amber-100 px-1 rounded">.env</code> file. Get one free from <a href="https://console.cloud.google.com" target="_blank" rel="noreferrer" className="underline font-bold">Google Cloud Console</a> → APIs &amp; Services → Credentials.</p>
                </div>
              </div>

              <GoogleOAuthButton />
            </div>
          )}

          {/* ── OUTLOOK TAB ── */}
          {tab === 'outlook' && (
            <div className="space-y-5">
              <div className="flex items-center gap-4 p-4 bg-blue-50 border border-blue-100 rounded-xl">
                <div className="w-12 h-12 bg-white rounded-full flex items-center justify-center shadow-sm flex-shrink-0">
                  <svg viewBox="0 0 48 48" className="w-7 h-7"><path fill="#1976D2" d="M28 8h14a2 2 0 0 1 2 2v28a2 2 0 0 1-2 2H28V8z"/><path fill="#42A5F5" d="M4 10a2 2 0 0 1 2-2h22v32H6a2 2 0 0 1-2-2V10z"/><path fill="#1565C0" d="M28 24 44 12v24L28 24z"/><path fill="#BBDEFB" d="m4 12 24 12L4 36V12z"/><path fill="#fff" d="M14 18c-3.3 0-6 2.7-6 6s2.7 6 6 6 6-2.7 6-6-2.7-6-6-6zm0 10c-2.2 0-4-1.8-4-4s1.8-4 4-4 4 1.8 4 4-1.8 4-4 4z"/></svg>
                </div>
                <div>
                  <p className="font-bold text-gray-900">Import from Outlook</p>
                  <p className="text-sm text-gray-600 mt-0.5">Export your Outlook contacts as CSV and import here</p>
                </div>
              </div>

              {/* Personal account limitation notice */}
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex gap-3">
                <AlertCircle size={18} className="text-amber-600 flex-shrink-0 mt-0.5" />
                <div className="text-sm text-amber-800">
                  <p className="font-bold">Personal Outlook accounts have a limitation</p>
                  <p className="mt-1">Microsoft no longer allows personal <code className="bg-amber-100 px-1 rounded">@outlook.com</code> accounts to register OAuth apps. The easiest workaround is to export your contacts as a CSV directly from Outlook and import them below.</p>
                </div>
              </div>

              {/* Step by step export guide */}
              <div className="space-y-3">
                <p className="text-sm font-bold text-gray-700">How to export from Outlook.com:</p>
                {[
                  { step: '1', text: 'Go to outlook.com → click the People icon (bottom left)' },
                  { step: '2', text: 'Click "Manage" → "Export contacts" → "Export"' },
                  { step: '3', text: 'A .csv file downloads to your computer' },
                  { step: '4', text: 'Switch to the "CSV Upload" tab and upload that file' },
                ].map(({ step, text }) => (
                  <div key={step} className="flex items-start gap-3 text-sm text-gray-600">
                    <span className="w-6 h-6 rounded-full bg-blue-100 text-blue-700 font-bold text-xs flex items-center justify-center flex-shrink-0 mt-0.5">{step}</span>
                    <span>{text}</span>
                  </div>
                ))}
              </div>

              <button
                onClick={() => setTab('csv')}
                className="w-full flex items-center justify-center gap-2 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-sm transition-colors active:scale-95"
              >
                <svg viewBox="0 0 48 48" className="w-5 h-5"><path fill="#1976D2" d="M28 8h14a2 2 0 0 1 2 2v28a2 2 0 0 1-2 2H28V8z"/><path fill="#42A5F5" d="M4 10a2 2 0 0 1 2-2h22v32H6a2 2 0 0 1-2-2V10z"/><path fill="#1565C0" d="M28 24 44 12v24L28 24z"/><path fill="#BBDEFB" d="m4 12 24 12L4 36V12z"/><path fill="#fff" d="M14 18c-3.3 0-6 2.7-6 6s2.7 6 6 6 6-2.7 6-6-2.7-6-6-6zm0 10c-2.2 0-4-1.8-4-4s1.8-4 4-4 4 1.8 4 4-1.8 4-4 4z"/></svg>
                Go to CSV Upload →
              </button>

              <a
                href="https://outlook.live.com/people/"
                target="_blank"
                rel="noreferrer"
                className="block w-full text-center py-2.5 border border-blue-200 text-blue-600 font-bold text-sm rounded-xl hover:bg-blue-50 transition-colors active:scale-95"
              >
                Open Outlook Contacts ↗
              </a>
            </div>
          )}
        </div>

        {/* Footer */}
        {importStep === 'preview' && tab === 'csv' && (
          <div className="px-6 py-4 border-t border-gray-100 bg-gray-50/50 flex justify-end gap-3 flex-shrink-0">
            <button
              onClick={() => { setImportStep('upload'); setParsedContacts([]); }}
              className="px-4 py-2 text-sm font-bold text-gray-600 hover:bg-gray-100 rounded-lg transition-colors active:scale-95"
            >
              Cancel
            </button>
            <button
              onClick={handleImport}
              disabled={importing}
              className="bg-[var(--color-primary)] text-white px-6 py-2 rounded-lg text-sm font-bold hover:bg-orange-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 shadow-sm active:scale-95"
            >
              {importing ? <><Loader2 size={16} className="animate-spin" /> Importing...</> : <><Upload size={16} /> Import {parsedContacts.length} Contacts</>}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

// Google OAuth Button — uses Google Identity Services (gis)
function GoogleOAuthButton() {
  const [loading, setLoading] = useState(false);
  const [connected, setConnected] = useState(false);
  const { user } = useAuth();

  const handleConnect = async () => {
    const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
    if (!clientId) {
      toast.error('VITE_GOOGLE_CLIENT_ID not set in .env file');
      return;
    }
    setLoading(true);
    try {
      // Load Google Identity Services
      await new Promise<void>((resolve, reject) => {
        if ((window as any).google?.accounts) { resolve(); return; }
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Failed to load Google Identity Services'));
        document.head.appendChild(script);
      });

      const tokenClient = (window as any).google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: 'https://www.googleapis.com/auth/contacts.readonly',
        callback: async (response: any) => {
          if (response.error) { toast.error('Google auth failed: ' + response.error); setLoading(false); return; }
          // Fetch contacts from Google People API
          const res = await fetch(
            `https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers,organizations&pageSize=1000`,
            { headers: { Authorization: `Bearer ${response.access_token}` } }
          );
          const data = await res.json();
          const connections = data.connections || [];
          let count = 0;
          for (const person of connections) {
            const name = person.names?.[0]?.displayName || '';
            const email = person.emailAddresses?.[0]?.value || '';
            const phone = person.phoneNumbers?.[0]?.value || '';
            const company = person.organizations?.[0]?.name || '';
            const role = person.organizations?.[0]?.title || '';
            if (name || email) {
              let duplicate = false;
              if (email && user?.uid) {
                const q = query(collection(db, 'contacts'), where('email', '==', email), where('userId', '==', user.uid));
                const snap = await getDocs(q);
                if (!snap.empty) duplicate = true;
              }
              if (!duplicate) {
                const initials = name.split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2) || '??';
                await addDoc(collection(db, 'contacts'), { 
                  name, 
                  email, 
                  phone, 
                  company, 
                  role, 
                  initials, 
                  userId: user?.uid || null,
                  createdAt: new Date().toISOString(), 
                  source: 'Gmail' 
                });
                count++;
              }
            }
          }
          toast.success(`Synced ${count} contacts from Gmail!`);
          setConnected(true);
          setLoading(false);
        }
      });
      tokenClient.requestAccessToken();
    } catch (err: any) {
      toast.error(err.message || 'Connection failed');
      setLoading(false);
    }
  };

  return (
    <button
      onClick={handleConnect}
      disabled={loading || connected}
      className={`w-full flex items-center justify-center gap-3 px-6 py-3 rounded-xl font-bold text-sm transition-all shadow-sm border active:scale-95 ${
        connected
          ? 'bg-green-50 border-green-200 text-green-700'
          : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400 hover:shadow-md'
      } disabled:opacity-50 disabled:cursor-not-allowed`}
    >
      {loading ? <Loader2 size={18} className="animate-spin" /> : connected ? <CheckCircle2 size={18} className="text-green-500" /> : (
        <svg viewBox="0 0 48 48" className="w-5 h-5"><path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"/><path fill="#FF3D00" d="m6.306 14.691 6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"/><path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0 1 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"/><path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"/></svg>
      )}
      {connected ? 'Gmail Connected ✓' : loading ? 'Connecting...' : 'Connect with Google'}
      {!connected && !loading && <ChevronRight size={16} className="ml-auto text-gray-400" />}
    </button>
  );
}


