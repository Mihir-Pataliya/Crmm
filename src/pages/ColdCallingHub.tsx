import { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import {
  Phone, PhoneCall, PhoneForwarded, Users, Calendar, Clock, Search,
  Plus, Upload, FileSpreadsheet, CheckCircle2, AlertCircle, TrendingUp,
  Filter, Download, ChevronRight, User, Building2, MapPin, Tag,
  MoreVertical, Edit2, Trash2, ArrowUpRight, BarChart3, RefreshCw,
  PhoneOutgoing, MessageSquare, Check, X, BellRing, Sparkles, UserCheck,
  ShieldCheck, Play, Pause, ChevronDown, CheckCheck, Volume2, History
} from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { useRole } from "../contexts/RoleContext";
import { useDialer } from "../contexts/DialerContext";
import { db, collection, query, where, onSnapshot, addDoc, setDoc, updateDoc, deleteDoc, doc, getDocs, orderBy, limit } from "../lib/firebase";
import { toast } from "../lib/toast";
import { apiFetch } from "../lib/api";
import { getBackendUrl } from "../lib/backendUrl";
import ReviewRatingDropdown, { type ReviewRating } from "../components/common/ReviewRatingDropdown";
import * as XLSX from "xlsx";

// ── Types ──────────────────────────────────────────────────────────────────
export type LeadStatus =
  | "not_called"
  | "attempted"
  | "contacted"
  | "followup_required"
  | "gatekeeper"
  | "interested"
  | "quoting"
  | "converted"
  | "not_interested";

export interface ColdLead {
  id?: string;
  companyName: string;
  contactPerson?: string;
  phoneNumber: string;
  displayPhone?: string;
  email?: string;
  address?: string;
  industry?: string;
  suburb?: string;
  state?: string;
  postcode?: string;
  notes?: string;
  status: LeadStatus;
  rating?: string;
  reviewRating?: string;
  reviewNotes?: string;
  assignedTo?: string;
  assignedToName?: string;
  assignedToEmail?: string;
  totalCallsMade?: number;
  lastCalledAt?: string;
  lastCallerName?: string;
  lastCallDuration?: string | number;
  lastRecordingUrl?: string | null;
  lastOutcome?: string;
  nextFollowupDate?: string;
  followupNote?: string;
  verifiedViaCallHistory?: boolean;
  callsFromCrmOnly?: boolean;
  createdAt: string;
  updatedAt: string;
}

export const STATUS_CONFIG: Record<LeadStatus, { label: string; bg: string; text: string; border: string; dot: string; description: string }> = {
  not_called: {
    label: "Not Contacted",
    bg: "bg-slate-100",
    text: "text-slate-700",
    border: "border-slate-200",
    dot: "bg-slate-400",
    description: "New lead, never called"
  },
  attempted: {
    label: "Attempted / Ringing",
    bg: "bg-amber-50",
    text: "text-amber-800",
    border: "border-amber-200",
    dot: "bg-amber-500",
    description: "No answer or busy tone"
  },
  contacted: {
    label: "Contacted / In Discussion",
    bg: "bg-blue-50",
    text: "text-blue-700",
    border: "border-blue-200",
    dot: "bg-blue-500",
    description: "Spoke with prospect"
  },
  followup_required: {
    label: "Follow-up Scheduled",
    bg: "bg-indigo-50",
    text: "text-indigo-700",
    border: "border-indigo-200",
    dot: "bg-indigo-500",
    description: "Scheduled callback / follow-up"
  },
  gatekeeper: {
    label: "Gatekeeper / Reception",
    bg: "bg-yellow-50",
    text: "text-yellow-800",
    border: "border-yellow-200",
    dot: "bg-yellow-500",
    description: "Reached assistant or receptionist"
  },
  interested: {
    label: "Interested / Warm",
    bg: "bg-emerald-50",
    text: "text-emerald-700",
    border: "border-emerald-200",
    dot: "bg-emerald-500",
    description: "Warm prospect requesting rates"
  },
  quoting: {
    label: "Quote / Proposal Sent",
    bg: "bg-purple-50",
    text: "text-purple-700",
    border: "border-purple-200",
    dot: "bg-purple-500",
    description: "Interstate rate proposal submitted"
  },
  converted: {
    label: "Deal / Customer Won",
    bg: "bg-green-50",
    text: "text-green-700",
    border: "border-green-200",
    dot: "bg-green-500",
    description: "Won customer account"
  },
  not_interested: {
    label: "Not Interested",
    bg: "bg-rose-50",
    text: "text-rose-700",
    border: "border-rose-200",
    dot: "bg-rose-500",
    description: "Not interested or disqualified"
  }
};

export function normalizePhoneForMatching(phone?: string): string {
  if (!phone) return "";
  const digits = String(phone).replace(/[^\d]/g, "");
  return digits.length >= 8 ? digits.slice(-8) : digits;
}

function formatPhoneDisplay(phone: string): string {
  if (!phone) return "";
  const cleaned = phone.replace(/[^\d+]/g, "");
  if (cleaned.startsWith("04") && cleaned.length === 10) {
    return `${cleaned.slice(0, 4)} ${cleaned.slice(4, 7)} ${cleaned.slice(7)}`;
  }
  if (cleaned.startsWith("+614") && cleaned.length === 12) {
    return `+61 ${cleaned.slice(3, 6)} ${cleaned.slice(6, 9)} ${cleaned.slice(9)}`;
  }
  if (cleaned.startsWith("614") && cleaned.length === 11) {
    return `+61 ${cleaned.slice(2, 5)} ${cleaned.slice(5, 8)} ${cleaned.slice(8)}`;
  }
  if (cleaned.startsWith("+61") && cleaned.length === 12) {
    return `+61 ${cleaned.slice(3, 4)} ${cleaned.slice(4, 8)} ${cleaned.slice(8)}`;
  }
  if (cleaned.startsWith("0") && cleaned.length === 10) {
    return `(${cleaned.slice(0, 2)}) ${cleaned.slice(2, 6)} ${cleaned.slice(6)}`;
  }
  return phone;
}

export function isLeadAssignedToUser(lead: ColdLead, targetUid?: string | null, targetEmail?: string | null): boolean {
  const email = (targetEmail || '').toLowerCase().trim();
  const uid = targetUid || '';

  // 1. Direct UID match
  if (uid && lead.assignedTo && lead.assignedTo === uid) return true;

  // 2. Direct Email match
  if (email && lead.assignedToEmail && lead.assignedToEmail.toLowerCase() === email) return true;

  // 3. Foram canonical account resolution (covers any casing or account UID variance)
  if (email.includes('foram') || uid === 'gy9cThP0Y3O4lENZjY45fdM2KG32') {
    if (lead.assignedTo === 'gy9cThP0Y3O4lENZjY45fdM2KG32') return true;
    if (lead.assignedToName?.toLowerCase() === 'foram') return true;
    if (lead.assignedToEmail?.toLowerCase().includes('foram')) return true;
  }

  // 4. Meshwa canonical account resolution (covers any casing or account UID variance)
  if (email.includes('meshwa') || uid === 'mEshWa7yAsbVzcS7MQoe4CciHE32') {
    if (lead.assignedTo === 'mEshWa7yAsbVzcS7MQoe4CciHE32') return true;
    if (lead.assignedToName?.toLowerCase() === 'meshwa') return true;
    if (lead.assignedToEmail?.toLowerCase().includes('meshwa')) return true;
  }

  // 5. Carwyn canonical account resolution
  if (email === 'sales@humefreight.com.au' || email.includes('carwyn') || uid === '6jIHGmNddCWpkmI8Nhxw9PT4DIE3') {
    if (lead.assignedTo === '6jIHGmNddCWpkmI8Nhxw9PT4DIE3') return true;
    if (lead.assignedToName?.toLowerCase() === 'carwyn') return true;
    if (lead.assignedToEmail?.toLowerCase() === 'sales@humefreight.com.au') return true;
  }

  // 6. Natasha canonical account resolution
  if (email.includes('natasha') || uid === 'heoZG83yAsbVzcS7MQoe4CciHE32') {
    if (lead.assignedTo === 'heoZG83yAsbVzcS7MQoe4CciHE32') return true;
    if (lead.assignedToName?.toLowerCase() === 'natasha') return true;
    if (lead.assignedToEmail?.toLowerCase().includes('natasha')) return true;
  }

  return false;
}

export default function ColdCallingHub() {
  const { user } = useAuth();
  const { isAdmin, teamMembers } = useRole();
  const { openDialer } = useDialer();

  const [activeTab, setActiveTab] = useState<"queue" | "import" | "tracker">("queue");
  const [leads, setLeads] = useState<ColdLead[]>([]);
  const [callLogs, setCallLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [repFilter, setRepFilter] = useState<string>("all");
  const [onlyOverdue, setOnlyOverdue] = useState(false);

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [showOutcomeModal, setShowOutcomeModal] = useState(false);
  const [selectedLead, setSelectedLead] = useState<ColdLead | null>(null);

  // Single Lead Form
  const [formData, setFormData] = useState({
    companyName: "",
    contactPerson: "",
    phoneNumber: "",
    email: "",
    industry: "",
    suburb: "",
    state: "VIC",
    notes: "",
    assignedTo: user?.uid || "",
    rating: "good"
  });

  // Outcome Logging Form
  const [outcomeData, setOutcomeData] = useState<{
    status: LeadStatus;
    nextFollowupDate: string;
    notes: string;
    callDuration: string;
    rating?: string;
  }>({
    status: "interested",
    nextFollowupDate: "",
    notes: "",
    callDuration: "01:30",
    rating: "unrated"
  });

  // Follow-Up Scheduling Modal State
  const [showFollowUpModal, setShowFollowUpModal] = useState(false);
  const [selectedFollowUpLead, setSelectedFollowUpLead] = useState<ColdLead | null>(null);
  const [followUpDateInput, setFollowUpDateInput] = useState("");
  const [followUpNotesInput, setFollowUpNotesInput] = useState("");

  // Call History Details Drawer / Modal State
  const [showCallHistoryModal, setShowCallHistoryModal] = useState(false);
  const [selectedHistoryLead, setSelectedHistoryLead] = useState<ColdLead | null>(null);
  const [selectedLeadCalls, setSelectedLeadCalls] = useState<any[]>([]);

  // CRM Only Calls Toggle Filter
  const [callsFromCrmOnlyFilter, setCallsFromCrmOnlyFilter] = useState(false);

  // ── 1. Real-time Subscription to Cold Leads & Call Logs ───────────────────
  useEffect(() => {
    setLoading(true);

    // 1. Dual-layer backend persistence hydration with Twilio call history verification
    apiFetch('/api/leads')
      .then(res => res.json())
      .then(data => {
        if (data?.leads && Array.isArray(data.leads)) {
          setLeads(prev => {
            const map = new Map<string, ColdLead>();
            data.leads.forEach((l: ColdLead) => { if (l.id) map.set(l.id, l); });
            prev.forEach(l => { if (l.id && !map.has(l.id)) map.set(l.id, l); });
            return Array.from(map.values());
          });
          setLoading(false);
        }
      })
      .catch(err => console.warn('[ColdCallingHub] Backend leads fetch notice:', err));

    // 2. Fetch historical Twilio recordings and call logs from backend (scoped for reps)
    const callLogsUrl = isAdmin ? '/api/twilio/call-logs?scope=all&limit=5000' : '/api/twilio/call-logs?scope=me&limit=500';
    apiFetch(callLogsUrl)
      .then(res => res.json())
      .then(data => {
        if (data?.calls && Array.isArray(data.calls)) {
          setCallLogs(prev => {
            const existingSids = new Set(prev.map(c => c.sid || c.id));
            const merged = [...prev];
            data.calls.forEach((c: any) => {
              const id = c.sid || c.id;
              if (id && !existingSids.has(id)) {
                existingSids.add(id);
                merged.push(c);
              }
            });
            return merged;
          });
        }
      })
      .catch(err => console.warn('[ColdCallingHub] Twilio calls fetch notice:', err));

    // 3. Firestore cold_calling_leads listener
    const leadsUnsub = onSnapshot(collection(db, "cold_calling_leads"), (snapshot) => {
      const docs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as ColdLead));
      setLeads(prev => {
        const map = new Map<string, ColdLead>();
        // Preserve any verified call stats already calculated
        prev.forEach(l => { if (l.id) map.set(l.id, l); });
        docs.forEach(l => {
          if (l.id) {
            const existing = map.get(l.id);
            if (existing && existing.verifiedViaCallHistory && !l.verifiedViaCallHistory) {
              map.set(l.id, { ...l, ...existing });
            } else {
              map.set(l.id, l);
            }
          }
        });
        return Array.from(map.values());
      });
      setLoading(false);
    }, (err) => {
      console.warn("[ColdCallingHub] Firestore leads fallback notice:", err);
      setLoading(false);
    });

    // 4. Firestore call_logs listener (scoped for non-admins)
    const callsQuery = isAdmin 
      ? query(collection(db, "call_logs"), orderBy("timestamp", "desc"), limit(500))
      : (user?.uid 
          ? query(collection(db, "call_logs"), where("userId", "==", user.uid), orderBy("timestamp", "desc"), limit(500))
          : null);
    const callsUnsub = callsQuery ? onSnapshot(callsQuery, (snapshot) => {
      const calls = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setCallLogs(prev => {
        const sidSet = new Set(calls.map((c: any) => c.sid || c.id));
        const kept = prev.filter((c: any) => !sidSet.has(c.sid || c.id));
        return [...calls, ...kept];
      });
    }, (err) => {
      console.warn("[ColdCallingHub] Firestore call logs notice:", err);
    }) : () => {};

    return () => {
      leadsUnsub();
      callsUnsub();
    };
  }, [user?.uid, isAdmin]);

  // Ensure non-admins cannot stay on restricted tabs
  useEffect(() => {
    if (!isAdmin && (activeTab === "tracker" || activeTab === "import")) {
      setActiveTab("queue");
    }
  }, [isAdmin, activeTab]);

  // ── 2. Call History Map & Phone Matching Engine ───────────────────────────
  const callHistoryMap = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const call of callLogs) {
      const d1 = normalizePhoneForMatching(call.phoneNumber);
      const d2 = normalizePhoneForMatching(call.from);
      const d3 = normalizePhoneForMatching(call.to);
      const d4 = normalizePhoneForMatching(call.number);
      [d1, d2, d3, d4].forEach(d => {
        if (d && d.length >= 8) {
          if (!map.has(d)) map.set(d, []);
          map.get(d)!.push(call);
        }
      });
    }
    return map;
  }, [callLogs]);

  // Automatically update lead statuses and call counts by verifying against Call History
  useEffect(() => {
    if (leads.length === 0 || callHistoryMap.size === 0) return;
    let anyChanged = false;
    const updated = leads.map(lead => {
      const norm = normalizePhoneForMatching(lead.phoneNumber);
      if (!norm || !callHistoryMap.has(norm)) return lead;

      const matches = [...(callHistoryMap.get(norm) || [])];
      matches.sort((a, b) => new Date(b.timestamp || b.dateCreated || 0).getTime() - new Date(a.timestamp || a.dateCreated || 0).getTime());
      const latestCall = matches[0];
      const verifiedCalls = Math.max(lead.totalCallsMade || 0, matches.length);

      let leadStatus = lead.status;
      if (!leadStatus || leadStatus === 'not_called') {
        const dur = parseInt(latestCall.duration || '0', 10);
        leadStatus = dur > 0 ? 'contacted' : 'attempted';
      }

      const callTime = latestCall.timestamp || latestCall.dateCreated;
      const lastCalledAt = (callTime && (!lead.lastCalledAt || new Date(callTime) > new Date(lead.lastCalledAt)))
        ? callTime
        : lead.lastCalledAt;

      if (
        lead.totalCallsMade !== verifiedCalls ||
        lead.status !== leadStatus ||
        lead.lastCalledAt !== lastCalledAt ||
        !lead.verifiedViaCallHistory ||
        !lead.callsFromCrmOnly
      ) {
        anyChanged = true;
        return {
          ...lead,
          totalCallsMade: verifiedCalls,
          status: leadStatus,
          lastOutcome: STATUS_CONFIG[leadStatus]?.label || lead.lastOutcome,
          lastCalledAt,
          lastCallerName: latestCall.userName || latestCall.agent || lead.lastCallerName,
          lastCallDuration: latestCall.duration || lead.lastCallDuration,
          lastRecordingUrl: latestCall.recordingUrl || latestCall.audioUrl || lead.lastRecordingUrl,
          verifiedViaCallHistory: true,
          callsFromCrmOnly: true
        };
      }
      return lead;
    });

    if (anyChanged) {
      setLeads(updated);
    }
  }, [callHistoryMap, leads]);

  // ── 3. Real-time WebRTC Dialer Call Ended Listener ─────────────────────────
  useEffect(() => {
    const handleCallEnded = (e: any) => {
      const detail = e.detail || {};
      const { phoneNumber, durationSec } = detail;
      if (!phoneNumber) return;
      const norm = normalizePhoneForMatching(phoneNumber);
      if (!norm) return;

      setLeads(prev => {
        let matchedLead: ColdLead | null = null;
        const next = prev.map(lead => {
          if (normalizePhoneForMatching(lead.phoneNumber) === norm) {
            const now = new Date().toISOString();
            const newCount = (lead.totalCallsMade || 0) + 1;
            const newStatus: LeadStatus = (lead.status === 'not_called' || !lead.status)
              ? ((durationSec && durationSec > 0) ? 'contacted' : 'attempted')
              : lead.status;

            matchedLead = {
              ...lead,
              status: newStatus,
              lastOutcome: STATUS_CONFIG[newStatus]?.label || 'Contacted',
              totalCallsMade: newCount,
              lastCalledAt: now,
              lastCallDuration: durationSec || 0,
              verifiedViaCallHistory: true,
              callsFromCrmOnly: true,
              updatedAt: now
            };
            return matchedLead;
          }
          return lead;
        });

        if (matchedLead) {
          const updated: ColdLead = matchedLead;
          toast.success(`📞 Verified CRM call with ${updated.companyName}! Lead status updated.`);
          // Dual-persist to backend
          apiFetch(`/api/leads/${updated.id}`, {
            method: 'PATCH',
            body: JSON.stringify(updated)
          }).catch(err => console.warn('[ColdCallingHub] Error syncing lead on call ended:', err));
        }
        return next;
      });
    };

    window.addEventListener('call_ended', handleCallEnded);
    return () => window.removeEventListener('call_ended', handleCallEnded);
  }, []);

  // ── 4. Top Analytics Metrics ──────────────────────────────────────────────
  const metrics = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().split("T")[0];
    
    // Non-admin staff strictly only see their own assigned lead pool metrics
    const accessibleLeads = isAdmin 
      ? leads 
      : leads.filter(l => isLeadAssignedToUser(l, user?.uid, user?.email));

    const todayCalls = callLogs.filter(c => c.timestamp && c.timestamp.startsWith(todayStr));
    const userTodayCalls = todayCalls.filter(c => c.userId === user?.uid);

    const followupsDue = accessibleLeads.filter(l => {
      if (!l.nextFollowupDate) return false;
      const fDate = l.nextFollowupDate.split("T")[0];
      return fDate <= todayStr && l.status !== "converted" && l.status !== "not_interested";
    });

    const notContactedCount = accessibleLeads.filter(l => !l.status || l.status === "not_called").length;
    const attemptedCount = accessibleLeads.filter(l => l.status === "attempted").length;
    const contactedCount = accessibleLeads.filter(l => l.status === "contacted").length;
    const interestedCount = accessibleLeads.filter(l => l.status === "interested").length;
    const quotingCount = accessibleLeads.filter(l => l.status === "quoting").length;
    const convertedCount = accessibleLeads.filter(l => l.status === "converted").length;
    const crmVerifiedCount = accessibleLeads.filter(l => l.verifiedViaCallHistory || l.callsFromCrmOnly || (l.totalCallsMade && l.totalCallsMade > 0)).length;
    const totalLeads = accessibleLeads.length;
    const calledLeads = accessibleLeads.filter(l => l.status !== "not_called" && (l.totalCallsMade || 0) > 0).length;

    const connectionRate = calledLeads > 0 
      ? Math.round(((contactedCount + interestedCount + quotingCount + convertedCount) / calledLeads) * 100) 
      : 0;

    return {
      totalLeads,
      todayCallsCount: userTodayCalls.length,
      allTodayCallsCount: todayCalls.length,
      followupsDueCount: followupsDue.length,
      notContactedCount,
      attemptedCount,
      contactedCount,
      interestedCount,
      quotingCount,
      convertedCount,
      crmVerifiedCount,
      connectionRate
    };
  }, [leads, callLogs, user?.uid, user?.email, isAdmin]);

  // ── 5. Follow-ups Due & Reminders List ────────────────────────────────────
  const dueFollowupLeads = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().split("T")[0];

    const accessible = isAdmin 
      ? leads 
      : leads.filter(l => isLeadAssignedToUser(l, user?.uid, user?.email));

    return accessible.filter(l => {
      if (!l.nextFollowupDate) return false;
      if (l.status === "converted" || l.status === "not_interested") return false;
      const fDate = l.nextFollowupDate.split("T")[0];
      return fDate <= todayStr || new Date(l.nextFollowupDate) <= now;
    }).sort((a, b) => new Date(a.nextFollowupDate!).getTime() - new Date(b.nextFollowupDate!).getTime());
  }, [leads, isAdmin, user?.uid, user?.email]);

  // ── 6. Filtered Leads List ────────────────────────────────────────────────
  const filteredLeads = useMemo(() => {
    const todayStr = new Date().toISOString().split("T")[0];

    return leads.filter(lead => {
      // Non-admins strictly only see leads assigned to their account
      if (!isAdmin) {
        if (!isLeadAssignedToUser(lead, user?.uid, user?.email)) return false;
      }

      if (statusFilter !== "all" && lead.status !== statusFilter) return false;

      if (onlyOverdue) {
        if (!lead.nextFollowupDate) return false;
        const fDate = lead.nextFollowupDate.split("T")[0];
        if (fDate > todayStr) return false;
      }

      if (callsFromCrmOnlyFilter) {
        const norm = normalizePhoneForMatching(lead.phoneNumber);
        const hasCalls = (lead.totalCallsMade && lead.totalCallsMade > 0) || lead.verifiedViaCallHistory || (norm && callHistoryMap.has(norm));
        if (!hasCalls) return false;
      }

      if (isAdmin) {
        if (repFilter === "my_leads") {
          if (!isLeadAssignedToUser(lead, user?.uid, user?.email)) return false;
        } else if (repFilter !== "all") {
          const selectedMember = teamMembers?.find(
            m => m.uid === repFilter || m.email?.toLowerCase() === repFilter.toLowerCase()
          );
          const memberUid = selectedMember?.uid || repFilter;
          const memberEmail = selectedMember?.email;
          if (!isLeadAssignedToUser(lead, memberUid, memberEmail)) return false;
        }
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchCompany = lead.companyName?.toLowerCase().includes(q);
        const matchContact = lead.contactPerson?.toLowerCase().includes(q);
        const matchPhone = lead.phoneNumber?.replace(/[^\d]/g, "").includes(q.replace(/[^\d]/g, ""));
        const matchSuburb = lead.suburb?.toLowerCase().includes(q);
        const matchIndustry = lead.industry?.toLowerCase().includes(q);
        if (!matchCompany && !matchContact && !matchPhone && !matchSuburb && !matchIndustry) return false;
      }

      return true;
    }).sort((a, b) => {
      if (a.nextFollowupDate && !b.nextFollowupDate) return -1;
      if (!a.nextFollowupDate && b.nextFollowupDate) return 1;
      if (a.nextFollowupDate && b.nextFollowupDate) {
        return new Date(a.nextFollowupDate).getTime() - new Date(b.nextFollowupDate).getTime();
      }
      return new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime();
    });
  }, [leads, statusFilter, repFilter, onlyOverdue, callsFromCrmOnlyFilter, searchQuery, user?.uid, user?.email, isAdmin, teamMembers, callHistoryMap]);

  // ── 4. Quick Actions ──────────────────────────────────────────────────────
  const handleStartCall = (lead: ColdLead) => {
    if (!lead.phoneNumber) {
      toast.error("No phone number for this company lead.");
      return;
    }
    setSelectedLead(lead);
    openDialer(lead.phoneNumber, lead.companyName ? `${lead.companyName} (${lead.contactPerson || "Lead"})` : lead.phoneNumber, "outbound", "ringing");
  };

  const handleOpenOutcomeModal = (lead: ColdLead) => {
    setSelectedLead(lead);
    setOutcomeData({
      status: lead.status || "interested",
      nextFollowupDate: lead.nextFollowupDate || "",
      notes: "",
      callDuration: "01:00",
      rating: lead.rating || lead.reviewRating || "unrated"
    });
    setShowOutcomeModal(true);
  };

  const handleSaveOutcome = async () => {
    if (!selectedLead?.id) return;
    try {
      const now = new Date().toISOString();
      const newCallsCount = (selectedLead.totalCallsMade || 0) + 1;
      const updatedNotes = outcomeData.notes.trim() 
        ? (selectedLead.notes ? selectedLead.notes + '\n\n' : '') + `[${new Date().toLocaleDateString()}] ${outcomeData.notes}`
        : selectedLead.notes || "";

      // 1. Immediate local state update
      setLeads(prev => prev.map(l => l.id === selectedLead.id ? {
        ...l,
        status: outcomeData.status,
        lastOutcome: STATUS_CONFIG[outcomeData.status].label,
        lastCalledAt: now,
        nextFollowupDate: outcomeData.nextFollowupDate || undefined,
        totalCallsMade: newCallsCount,
        notes: updatedNotes,
        rating: outcomeData.rating || l.rating,
        reviewRating: outcomeData.rating || l.reviewRating,
        updatedAt: now
      } : l));

      // 2. Dual-persist to backend leads endpoint (which syncs to contacts.json too!)
      apiFetch(`/api/leads/${selectedLead.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: outcomeData.status,
          lastOutcome: STATUS_CONFIG[outcomeData.status].label,
          lastCalledAt: now,
          nextFollowupDate: outcomeData.nextFollowupDate || null,
          totalCallsMade: newCallsCount,
          notes: updatedNotes,
          rating: outcomeData.rating,
          reviewRating: outcomeData.rating,
          updatedAt: now
        })
      }).catch(e => console.warn('[ColdCallingHub] Backend outcome sync note:', e));

      // 3. Persist to Firestore if available
      try {
        await setDoc(doc(db, "cold_calling_leads", selectedLead.id), {
          status: outcomeData.status,
          lastOutcome: STATUS_CONFIG[outcomeData.status].label,
          lastCalledAt: now,
          nextFollowupDate: outcomeData.nextFollowupDate || null,
          totalCallsMade: newCallsCount,
          notes: updatedNotes,
          rating: outcomeData.rating,
          reviewRating: outcomeData.rating,
          updatedAt: now
        }, { merge: true });
      } catch (fsErr) {
        console.warn('[ColdCallingHub] Firestore lead update deferred/quota:', fsErr);
      }

      try {
        await addDoc(collection(db, "activities"), {
          type: "call",
          description: `Cold Call with ${selectedLead.companyName} (${selectedLead.contactPerson || selectedLead.phoneNumber}): Marked as "${STATUS_CONFIG[outcomeData.status].label}"`,
          timestamp: now,
          userId: user?.uid
        });
      } catch (actErr) {
        console.warn('[ColdCallingHub] Activity log deferred/quota:', actErr);
      }

      toast.success("Call outcome and follow-up logged!");
      setShowOutcomeModal(false);
      setSelectedLead(null);
    } catch (err: any) {
      console.error("Error saving call outcome:", err);
      toast.error("Failed to save outcome: " + err.message);
    }
  };

  const handleAddSingleLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.companyName.trim() || !formData.phoneNumber.trim()) {
      toast.error("Company Name and Phone Number are required.");
      return;
    }

    try {
      const now = new Date().toISOString();
      const assignedMember = teamMembers?.find(m => m.uid === formData.assignedTo);

      await addDoc(collection(db, "cold_calling_leads"), {
        companyName: formData.companyName.trim(),
        contactPerson: formData.contactPerson.trim() || "",
        phoneNumber: formData.phoneNumber.trim(),
        email: formData.email.trim() || "",
        industry: formData.industry.trim() || "Freight & Logistics",
        suburb: formData.suburb.trim() || "",
        state: formData.state || "VIC",
        notes: formData.notes.trim() || "",
        status: "not_called",
        rating: formData.rating || "good",
        reviewRating: formData.rating || "good",
        assignedTo: formData.assignedTo || user?.uid || null,
        assignedToName: assignedMember?.name || user?.displayName || user?.email?.split('@')[0] || 'Unassigned',
        assignedToEmail: assignedMember?.email || user?.email || '',
        totalCallsMade: 0,
        createdAt: now,
        updatedAt: now
      });

      toast.success("Company lead added to queue!");
      setShowAddModal(false);
      setFormData({
        companyName: "",
        contactPerson: "",
        phoneNumber: "",
        email: "",
        industry: "",
        suburb: "",
        state: "VIC",
        notes: "",
        assignedTo: user?.uid || "",
        rating: "good"
      });
    } catch (err: any) {
      console.error("Error adding lead:", err);
      toast.error("Failed to add lead: " + err.message);
    }
  };

  const handleDeleteLead = async (id: string) => {
    if (!window.confirm("Are you sure you want to remove this lead from the queue?")) return;
    try {
      await deleteDoc(doc(db, "cold_calling_leads", id));
      toast.success("Lead removed.");
    } catch (err: any) {
      toast.error("Failed to delete lead.");
    }
  };

  const handleQuickUpdateStatus = async (lead: ColdLead, newStatus: LeadStatus) => {
    if (!lead.id) return;
    const now = new Date().toISOString();
    const label = STATUS_CONFIG[newStatus]?.label || newStatus;

    // 1. Instant local update
    setLeads(prev => prev.map(l => l.id === lead.id ? {
      ...l,
      status: newStatus,
      lastOutcome: label,
      updatedAt: now
    } : l));

    toast.success(`Stage updated to "${label}"`);

    // 2. Dual-persist to backend
    apiFetch(`/api/leads/${lead.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: newStatus,
        lastOutcome: label,
        updatedAt: now
      })
    }).catch(err => console.warn('[ColdCallingHub] Stage update sync note:', err));

    // 3. Persist to Firestore
    try {
      await setDoc(doc(db, "cold_calling_leads", lead.id), {
        status: newStatus,
        lastOutcome: label,
        updatedAt: now
      }, { merge: true });
    } catch (e) {
      console.warn('[ColdCallingHub] Firestore update deferred:', e);
    }
  };

  const handleLeadRatingChange = async (lead: ColdLead, newRating: string | null) => {
    if (!lead.id) return;
    const finalRating = newRating || 'unrated';
    const now = new Date().toISOString();

    // 1. Instant local state update
    setLeads(prev => prev.map(l => l.id === lead.id ? {
      ...l,
      rating: finalRating,
      reviewRating: finalRating,
      updatedAt: now
    } : l));

    toast.success(`Review set to ${finalRating.charAt(0).toUpperCase() + finalRating.slice(1)}`);

    // 2. Dual-persist to backend leads endpoint (which syncs to contacts.json too!)
    apiFetch(`/api/leads/${lead.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        rating: finalRating,
        reviewRating: finalRating,
        updatedAt: now
      })
    }).catch(err => console.warn('[ColdCallingHub] Rating sync note:', err));

    // 3. Persist to Firestore
    try {
      await setDoc(doc(db, "cold_calling_leads", lead.id), {
        rating: finalRating,
        reviewRating: finalRating,
        updatedAt: now
      }, { merge: true });
    } catch (e) {
      console.warn('[ColdCallingHub] Firestore rating update deferred:', e);
    }
  };

  const handleOpenFollowUpModal = (lead: ColdLead) => {
    setSelectedFollowUpLead(lead);
    setShowFollowUpModal(true);
  };

  const handleScheduleFollowUp = async (lead: ColdLead, followupDateIso: string, notes: string) => {
    if (!lead.id) return;
    const now = new Date().toISOString();
    const updatedNotes = notes.trim()
      ? (lead.notes ? lead.notes + '\n\n' : '') + `[Follow-up Set ${new Date().toLocaleDateString()}] ${notes}`
      : lead.notes || "";

    setLeads(prev => prev.map(l => l.id === lead.id ? {
      ...l,
      status: "followup_required",
      lastOutcome: STATUS_CONFIG.followup_required.label,
      nextFollowupDate: followupDateIso,
      followupNote: notes.trim(),
      notes: updatedNotes,
      updatedAt: now
    } : l));

    toast.success(`📅 Follow-up scheduled for ${new Date(followupDateIso).toLocaleDateString()} at ${new Date(followupDateIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);

    apiFetch(`/api/leads/${lead.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: "followup_required",
        lastOutcome: STATUS_CONFIG.followup_required.label,
        nextFollowupDate: followupDateIso,
        followupNote: notes.trim(),
        notes: updatedNotes,
        updatedAt: now
      })
    }).catch(err => console.warn('[ColdCallingHub] Followup sync note:', err));

    try {
      await updateDoc(doc(db, "cold_calling_leads", lead.id), {
        status: "followup_required",
        lastOutcome: STATUS_CONFIG.followup_required.label,
        nextFollowupDate: followupDateIso,
        followupNote: notes.trim(),
        notes: updatedNotes,
        updatedAt: now
      });
    } catch (e) {}
  };

  const handleSnoozeFollowUp = async (lead: ColdLead, hours: number = 1) => {
    if (!lead.id) return;
    const now = new Date();
    const newFollowup = new Date(now.getTime() + hours * 60 * 60 * 1000).toISOString();

    setLeads(prev => prev.map(l => l.id === lead.id ? {
      ...l,
      nextFollowupDate: newFollowup,
      updatedAt: now.toISOString()
    } : l));

    toast.success(`⏱️ Snoozed follow-up with ${lead.companyName} for ${hours}h`);

    apiFetch(`/api/leads/${lead.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ nextFollowupDate: newFollowup, updatedAt: now.toISOString() })
    }).catch(() => {});
  };

  const handleRescheduleTomorrow = async (lead: ColdLead) => {
    if (!lead.id) return;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(10, 0, 0, 0);
    const newFollowup = tomorrow.toISOString();

    setLeads(prev => prev.map(l => l.id === lead.id ? {
      ...l,
      nextFollowupDate: newFollowup,
      updatedAt: new Date().toISOString()
    } : l));

    toast.success(`📅 Rescheduled with ${lead.companyName} for Tomorrow 10:00 AM`);

    apiFetch(`/api/leads/${lead.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ nextFollowupDate: newFollowup, updatedAt: new Date().toISOString() })
    }).catch(() => {});
  };

  const handleCompleteFollowUp = async (lead: ColdLead) => {
    if (!lead.id) return;
    const now = new Date().toISOString();

    setLeads(prev => prev.map(l => l.id === lead.id ? {
      ...l,
      nextFollowupDate: undefined,
      followupNote: undefined,
      updatedAt: now
    } : l));

    toast.success(`✅ Follow-up completed for ${lead.companyName}`);

    apiFetch(`/api/leads/${lead.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ nextFollowupDate: null, followupNote: null, updatedAt: now })
    }).catch(() => {});
  };

  const handleOpenCallHistory = (lead: ColdLead) => {
    const norm = normalizePhoneForMatching(lead.phoneNumber);
    const matches = norm && callHistoryMap.has(norm) ? [...callHistoryMap.get(norm)!] : [];
    matches.sort((a, b) => new Date(b.timestamp || b.dateCreated || 0).getTime() - new Date(a.timestamp || a.dateCreated || 0).getTime());
    setSelectedHistoryLead(lead);
    setSelectedLeadCalls(matches);
    setShowCallHistoryModal(true);
  };

  const handleSyncCallHistoryBackend = async () => {
    try {
      toast.info("Verifying leads with call history...");
      const res = await apiFetch('/api/leads/sync-call-history', { method: 'POST' });
      const data = await res.json();
      if (data?.leads) {
        setLeads(data.leads);
        toast.success(`Synced & verified ${data.leads.length} leads with Call History!`);
      }
    } catch (e: any) {
      toast.error("Call history sync failed: " + (e?.message || e));
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6 font-sans">
      
      {/* ── Page Header ────────────────────────────────────────────── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <nav className="flex items-center gap-2 text-xs text-slate-400 mb-1">
            <span>Sales & Outreach</span>
            <ChevronRight size={12} />
            <span className="text-orange-600 font-semibold">Cold Calling Hub</span>
          </nav>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2.5">
              Cold Calling & Prospecting
              <span className="text-xs px-2.5 py-0.5 rounded-full font-bold bg-orange-100 text-orange-700 border border-orange-200">
                Power Queue
              </span>
            </h1>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
              <ShieldCheck size={12} className="text-emerald-600" />
              Calls from CRM Only
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Target company dialer, automated follow-up scheduler, call history verification, and sales stage pipeline.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={handleSyncCallHistoryBackend}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold rounded-xl shadow-xs flex items-center gap-1.5 transition-all"
            title="Sync and verify leads against call logs"
          >
            <RefreshCw size={13} className="text-blue-600" />
            Sync Call History
          </button>

          {isAdmin && (
            <button
              onClick={() => setActiveTab("import")}
              className="px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold rounded-xl shadow-xs flex items-center gap-2 transition-all"
            >
              <Upload size={14} className="text-orange-500" />
              Import Excel / CSV
            </button>
          )}

          <button
            onClick={() => setShowAddModal(true)}
            className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold rounded-xl shadow-sm shadow-orange-500/20 active:scale-95 flex items-center gap-2 transition-all"
          >
            <Plus size={15} />
            Add Target Company
          </button>
        </div>
      </div>

      {/* ── Top Metrics Strip ────────────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Leads</span>
          <div className="text-2xl font-black text-slate-900 mt-1">{metrics.totalLeads}</div>
          <span className="text-[11px] text-slate-500 font-medium">In Calling Pool</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Today calls</span>
          <div className="text-2xl font-black text-orange-600 mt-1">{metrics.todayCallsCount}</div>
          <span className="text-[11px] text-slate-500 font-medium">Your Calls Today</span>
        </div>

        <div 
          onClick={() => { setOnlyOverdue(true); setStatusFilter("all"); setActiveTab("queue"); }}
          className="bg-white p-4 rounded-2xl border border-blue-200/80 shadow-xs cursor-pointer hover:border-blue-400 transition-colors"
        >
          <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 flex items-center gap-1">
            <BellRing size={10} /> Follow-ups Due
          </span>
          <div className="text-2xl font-black text-blue-600 mt-1">{metrics.followupsDueCount}</div>
          <span className="text-[11px] text-blue-500 font-medium underline">Click to Filter</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600">Contacted</span>
          <div className="text-2xl font-black text-blue-600 mt-1">{metrics.contactedCount}</div>
          <span className="text-[11px] text-slate-500 font-medium">In Discussion</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">Warm / Won</span>
          <div className="text-2xl font-black text-emerald-600 mt-1">{metrics.interestedCount + metrics.convertedCount}</div>
          <span className="text-[11px] text-slate-500 font-medium">Active Pipeline</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Connect Rate</span>
          <div className="text-2xl font-black text-slate-900 mt-1">{metrics.connectionRate}%</div>
          <span className="text-[11px] text-slate-500 font-medium">Positive Response</span>
        </div>
      </div>

      {/* ── FOLLOW-UPS & REMINDERS ALERT BANNER ────────────────────── */}
      {dueFollowupLeads.length > 0 && (
        <div className="bg-gradient-to-r from-blue-50 via-indigo-50 to-white border border-blue-200 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="relative flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-blue-600"></span>
              </span>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <BellRing size={15} className="text-blue-600" />
                Follow-ups & Reminders Due Today ({dueFollowupLeads.length})
              </h3>
            </div>
            <button
              onClick={() => { setOnlyOverdue(true); setStatusFilter("all"); }}
              className="text-xs font-bold text-blue-600 hover:text-blue-800 underline"
            >
              View All Reminders
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {dueFollowupLeads.slice(0, 3).map((lead) => {
              const isOverdue = lead.nextFollowupDate && new Date(lead.nextFollowupDate) < new Date();
              return (
                <div key={lead.id} className="bg-white rounded-xl border border-blue-100 p-3.5 shadow-2xs space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                        <Building2 size={12} className="text-slate-400" />
                        {lead.companyName}
                      </h4>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {lead.contactPerson || "Lead Contact"} • <span className="font-mono">{formatPhoneDisplay(lead.phoneNumber)}</span>
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      isOverdue ? "bg-rose-100 text-rose-700 border border-rose-200" : "bg-blue-100 text-blue-700 border border-blue-200"
                    }`}>
                      {isOverdue ? "Overdue" : "Due Today"}
                    </span>
                  </div>

                  {lead.followupNote && (
                    <p className="text-[11px] text-slate-600 italic bg-slate-50 p-2 rounded-lg border border-slate-100 line-clamp-2">
                      "{lead.followupNote}"
                    </p>
                  )}

                  <div className="flex items-center justify-between pt-1 gap-1.5">
                    <button
                      onClick={() => handleStartCall(lead)}
                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 shadow-2xs"
                      title="Call from CRM"
                    >
                      <PhoneCall size={11} />
                      Call Now
                    </button>
                    <button
                      onClick={() => handleSnoozeFollowUp(lead, 1)}
                      className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-semibold"
                      title="Snooze 1 hour"
                    >
                      Snooze 1h
                    </button>
                    <button
                      onClick={() => handleRescheduleTomorrow(lead)}
                      className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-semibold"
                      title="Move to tomorrow 10:00 AM"
                    >
                      Tomorrow
                    </button>
                    <button
                      onClick={() => handleCompleteFollowUp(lead)}
                      className="p-1 text-slate-400 hover:text-emerald-600 rounded-lg"
                      title="Mark Complete"
                    >
                      <Check size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Navigation Tabs ─────────────────────────────────────────── */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          onClick={() => setActiveTab("queue")}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-2 ${
            activeTab === "queue"
              ? "bg-slate-900 text-white shadow-xs"
              : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
          }`}
        >
          <PhoneOutgoing size={14} />
          Calling Queue ({filteredLeads.length})
        </button>

        {isAdmin && (
          <>
            <button
              onClick={() => setActiveTab("import")}
              className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-2 ${
                activeTab === "import"
                  ? "bg-slate-900 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              <FileSpreadsheet size={14} />
              Excel / CSV Importer
            </button>

            <button
              onClick={() => setActiveTab("tracker")}
              className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-2 ${
                activeTab === "tracker"
                  ? "bg-slate-900 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              <BarChart3 size={14} />
              Rep Activity & Admin Tracker
            </button>
          </>
        )}
      </div>

      {/* ── TAB 1: CALLING QUEUE ──────────────────────────────────────── */}
      {activeTab === "queue" && (
        <div className="space-y-4">
          
          {/* Pipeline Stage Quick Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            <button
              onClick={() => { setStatusFilter("all"); setOnlyOverdue(false); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                statusFilter === "all" && !onlyOverdue
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
              }`}
            >
              All Leads ({leads.length})
            </button>

            <button
              onClick={() => { setStatusFilter("not_called"); setOnlyOverdue(false); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                statusFilter === "not_called" && !onlyOverdue
                  ? "bg-slate-700 text-white shadow-2xs"
                  : "bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-slate-400" />
              Not Contacted ({metrics.notContactedCount})
            </button>

            <button
              onClick={() => { setStatusFilter("contacted"); setOnlyOverdue(false); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                statusFilter === "contacted" && !onlyOverdue
                  ? "bg-blue-600 text-white shadow-2xs"
                  : "bg-white text-blue-700 hover:bg-blue-50 border border-blue-200"
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-blue-500" />
              Contacted ({metrics.contactedCount})
            </button>

            <button
              onClick={() => { setStatusFilter("followup_required"); setOnlyOverdue(false); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                statusFilter === "followup_required"
                  ? "bg-indigo-600 text-white shadow-2xs"
                  : "bg-white text-indigo-700 hover:bg-indigo-50 border border-indigo-200"
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-indigo-500" />
              Follow-up Scheduled ({leads.filter(l => l.status === "followup_required").length})
            </button>

            <button
              onClick={() => { setStatusFilter("interested"); setOnlyOverdue(false); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                statusFilter === "interested" && !onlyOverdue
                  ? "bg-emerald-600 text-white shadow-2xs"
                  : "bg-white text-emerald-700 hover:bg-emerald-50 border border-emerald-200"
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              Interested / Warm ({metrics.interestedCount})
            </button>

            <button
              onClick={() => { setStatusFilter("quoting"); setOnlyOverdue(false); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                statusFilter === "quoting" && !onlyOverdue
                  ? "bg-purple-600 text-white shadow-2xs"
                  : "bg-white text-purple-700 hover:bg-purple-50 border border-purple-200"
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-purple-500" />
              Quoting ({metrics.quotingCount})
            </button>

            <button
              onClick={() => { setStatusFilter("converted"); setOnlyOverdue(false); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                statusFilter === "converted" && !onlyOverdue
                  ? "bg-green-600 text-white shadow-2xs"
                  : "bg-white text-green-700 hover:bg-green-50 border border-green-200"
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-green-500" />
              Customer Won ({metrics.convertedCount})
            </button>

            <button
              onClick={() => { setStatusFilter("attempted"); setOnlyOverdue(false); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                statusFilter === "attempted" && !onlyOverdue
                  ? "bg-amber-600 text-white shadow-2xs"
                  : "bg-white text-amber-700 hover:bg-amber-50 border border-amber-200"
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              Attempted ({metrics.attemptedCount})
            </button>

            <button
              onClick={() => { setStatusFilter("gatekeeper"); setOnlyOverdue(false); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                statusFilter === "gatekeeper" && !onlyOverdue
                  ? "bg-yellow-600 text-white shadow-2xs"
                  : "bg-white text-yellow-800 hover:bg-yellow-50 border border-yellow-200"
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-yellow-500" />
              Gatekeeper
            </button>
          </div>

          {/* Filter Bar */}
          <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[260px]">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search company, contact person, phone, suburb..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500"
                />
              </div>
              {searchQuery && (
                <button onClick={() => setSearchQuery("")} className="text-xs text-slate-400 hover:text-slate-600">
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none"
              >
                <option value="all">All Stages</option>
                {Object.entries(STATUS_CONFIG).map(([key, cfg]) => (
                  <option key={key} value={key}>{cfg.label}</option>
                ))}
              </select>

              {isAdmin && (
                <select
                  value={repFilter}
                  onChange={(e) => setRepFilter(e.target.value)}
                  className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none"
                >
                  <option value="all">All Reps</option>
                  <option value="my_leads">My Assigned Leads</option>
                  {teamMembers?.map(m => (
                    <option key={m.uid} value={m.uid}>{m.name}</option>
                  ))}
                </select>
              )}

              {/* Calls from CRM Only Filter Toggle */}
              <button
                onClick={() => setCallsFromCrmOnlyFilter(!callsFromCrmOnlyFilter)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors flex items-center gap-1.5 ${
                  callsFromCrmOnlyFilter
                    ? "bg-emerald-50 text-emerald-800 border-emerald-300 ring-2 ring-emerald-500/20"
                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                }`}
                title="Filter leads with verified calls"
              >
                <ShieldCheck size={13} className={callsFromCrmOnlyFilter ? "text-emerald-600" : "text-slate-400"} />
                Calls from CRM Only
              </button>

              <button
                onClick={() => setOnlyOverdue(!onlyOverdue)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors flex items-center gap-1.5 ${
                  onlyOverdue 
                    ? "bg-blue-50 text-blue-700 border-blue-300 ring-2 ring-blue-500/20" 
                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                }`}
              >
                <BellRing size={12} />
                Due Follow-ups ({dueFollowupLeads.length})
              </button>
            </div>
          </div>

          {/* Table of Leads */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                    <th className="py-3 px-4">Company & Location</th>
                    <th className="py-3 px-4">Contact Person</th>
                    <th className="py-3 px-4">Phone Number & Calls</th>
                    <th className="py-3 px-4">Lead Stage</th>
                    <th className="py-3 px-4">Review</th>
                    <th className="py-3 px-4">Next Follow-up & Reminder</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        <RefreshCw size={20} className="animate-spin mx-auto mb-2 text-orange-500" />
                        Loading cold calling queue and verifying call history...
                      </td>
                    </tr>
                  ) : filteredLeads.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        <Building2 size={32} className="mx-auto mb-2 text-slate-300" />
                        <p className="text-sm font-bold text-slate-700">No leads found</p>
                        <p className="text-xs text-slate-400 mt-1">Adjust your filters or import new target company leads.</p>
                      </td>
                    </tr>
                  ) : (
                    filteredLeads.map((lead) => {
                      const isOverdue = lead.nextFollowupDate && new Date(lead.nextFollowupDate) < new Date();
                      const callsCount = lead.totalCallsMade || 0;
                      const isCrmVerified = lead.verifiedViaCallHistory || lead.callsFromCrmOnly || callsCount > 0;

                      return (
                        <tr key={lead.id} className="hover:bg-slate-50/60 transition-colors group">
                          
                          {/* Company & Suburb */}
                          <td className="py-3.5 px-4">
                            <div className="font-bold text-slate-900 flex items-center gap-1.5">
                              <Building2 size={13} className="text-slate-400 flex-shrink-0" />
                              {lead.companyName}
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                              {lead.industry && <span className="font-medium text-slate-500">{lead.industry}</span>}
                              {lead.suburb && (
                                <span className="flex items-center gap-0.5">
                                  <MapPin size={10} /> {lead.suburb} {lead.state}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Contact Person */}
                          <td className="py-3.5 px-4">
                            <div className="font-medium text-slate-800">
                              {lead.contactPerson || <span className="text-slate-400 italic">Not specified</span>}
                            </div>
                            {lead.email && (
                              <div className="text-[11px] text-slate-400 font-mono">{lead.email}</div>
                            )}
                            {lead.assignedToName && (
                              <div className="text-[10px] text-slate-400 mt-0.5">Rep: {lead.assignedToName}</div>
                            )}
                          </td>

                          {/* Phone Number & Calls */}
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold text-slate-800">
                                {formatPhoneDisplay(lead.phoneNumber)}
                              </span>
                              {isCrmVerified && (
                                <span className="inline-flex items-center gap-0.5 text-emerald-600" title="Call Verified">
                                  <ShieldCheck size={13} />
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2 mt-1">
                              <button
                                onClick={() => handleOpenCallHistory(lead)}
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full transition-colors flex items-center gap-1 ${
                                  callsCount > 0 
                                    ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200" 
                                    : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                                }`}
                                title="Click to view full call logs & recordings"
                              >
                                <PhoneOutgoing size={9} />
                                {callsCount} {callsCount === 1 ? 'call' : 'calls'}
                              </button>

                              {lead.lastCalledAt && (
                                <span className="text-[10px] text-slate-400">
                                  Last: {new Date(lead.lastCalledAt).toLocaleDateString()}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Lead Stage - 1-Click Interactive Dropdown */}
                          <td className="py-3.5 px-4">
                            <LeadStageDropdown
                              lead={lead}
                              onSelectStage={handleQuickUpdateStatus}
                            />
                          </td>

                          {/* Review Rating */}
                          <td className="py-3.5 px-4">
                            <ReviewRatingDropdown
                              currentRating={lead.rating || lead.reviewRating}
                              onSelectRating={(r) => handleLeadRatingChange(lead, r)}
                              size="sm"
                              showStars
                            />
                          </td>

                          {/* Next Followup & Reminder */}
                          <td className="py-3.5 px-4">
                            {lead.nextFollowupDate ? (
                              <div className="space-y-1">
                                <div className={`font-semibold text-xs flex items-center gap-1 ${isOverdue ? "text-rose-600" : "text-slate-800"}`}>
                                  <Calendar size={12} className={isOverdue ? "text-rose-500" : "text-blue-500"} />
                                  <span>{new Date(lead.nextFollowupDate).toLocaleDateString()}</span>
                                  <span className="text-[10px] font-normal text-slate-400">
                                    {new Date(lead.nextFollowupDate).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                  </span>
                                </div>

                                {lead.followupNote && (
                                  <p className="text-[10px] text-slate-500 truncate max-w-[180px]" title={lead.followupNote}>
                                    {lead.followupNote}
                                  </p>
                                )}

                                <div className="flex items-center gap-2 text-[10px]">
                                  <button
                                    onClick={() => handleSnoozeFollowUp(lead, 1)}
                                    className="text-slate-400 hover:text-slate-700 font-medium"
                                  >
                                    +1h
                                  </button>
                                  <span>•</span>
                                  <button
                                    onClick={() => handleRescheduleTomorrow(lead)}
                                    className="text-slate-400 hover:text-slate-700 font-medium"
                                  >
                                    Tmrw
                                  </button>
                                  <span>•</span>
                                  <button
                                    onClick={() => handleCompleteFollowUp(lead)}
                                    className="text-emerald-600 hover:text-emerald-800 font-bold"
                                  >
                                    Done
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                onClick={() => handleOpenFollowUpModal(lead)}
                                className="text-[11px] text-slate-400 hover:text-orange-600 flex items-center gap-1 font-medium transition-colors"
                              >
                                <Calendar size={11} />
                                + Set Follow-up
                              </button>
                            )}
                          </td>

                          {/* Actions */}
                          <td className="py-3.5 px-4 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {/* One-Click Call Button */}
                              <button
                                onClick={() => handleStartCall(lead)}
                                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow-xs flex items-center gap-1.5 transition-transform active:scale-95"
                                title="Place Call from CRM"
                              >
                                <PhoneCall size={12} />
                                Call
                              </button>

                              {/* Follow-up Quick Scheduler */}
                              <button
                                onClick={() => handleOpenFollowUpModal(lead)}
                                className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-semibold rounded-lg transition-colors flex items-center gap-1"
                                title="Schedule Follow-up Reminder"
                              >
                                <Clock size={12} />
                                Follow-up
                              </button>

                              {/* Log Outcome */}
                              <button
                                onClick={() => handleOpenOutcomeModal(lead)}
                                className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-lg transition-colors"
                                title="Log Outcome & Notes"
                              >
                                Log
                              </button>

                              {/* Delete */}
                              <button
                                onClick={() => lead.id && handleDeleteLead(lead.id)}
                                className="p-1.5 text-slate-300 hover:text-rose-600 rounded-lg transition-colors"
                                title="Delete"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL: SCHEDULE FOLLOW-UP & REMINDER ────────────────────── */}
      <FollowUpQuickModal
        isOpen={showFollowUpModal}
        lead={selectedFollowUpLead}
        onClose={() => { setShowFollowUpModal(false); setSelectedFollowUpLead(null); }}
        onSchedule={handleScheduleFollowUp}
      />

      {/* ── MODAL: CALL HISTORY & RECORDINGS DRAWER ─────────────────── */}
      <CallHistoryModal
        isOpen={showCallHistoryModal}
        lead={selectedHistoryLead}
        calls={selectedLeadCalls}
        onClose={() => { setShowCallHistoryModal(false); setSelectedHistoryLead(null); }}
        onCallNow={handleStartCall}
      />

      {/* ── TAB 2: EXCEL / CSV BULK IMPORTER ────────────────────────── */}
      {activeTab === "import" && (
        <ExcelBulkLeadImporter
          onImportComplete={() => {
            setActiveTab("queue");
          }}
        />
      )}

      {/* ── TAB 3: ADMIN EMPLOYEE TRACKER ────────────────────────────── */}
      {activeTab === "tracker" && (
        <AdminEmployeeCallTracker
          teamMembers={teamMembers || []}
          callLogs={callLogs}
          leads={leads}
        />
      )}

      {/* ── MODAL: LOG CALL OUTCOME ─────────────────────────────────── */}
      {showOutcomeModal && selectedLead && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[999] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm">Log Call Outcome</h3>
                <p className="text-xs text-slate-400">{selectedLead.companyName} ({formatPhoneDisplay(selectedLead.phoneNumber)})</p>
              </div>
              <button onClick={() => setShowOutcomeModal(false)} className="text-slate-400 hover:text-white p-1">
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Call Outcome</label>
                <div className="grid grid-cols-2 gap-2">
                  {(Object.keys(STATUS_CONFIG) as LeadStatus[]).map((key) => {
                    const cfg = STATUS_CONFIG[key];
                    const isSelected = outcomeData.status === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setOutcomeData({ ...outcomeData, status: key })}
                        className={`px-3 py-2 rounded-xl text-xs font-semibold text-left border transition-all flex items-center gap-2 ${
                          isSelected 
                            ? `${cfg.bg} ${cfg.text} ${cfg.border} ring-2 ring-orange-500/20` 
                            : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full ${cfg.dot}`} />
                        <span className="truncate">{cfg.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Review / Quality Rating */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Review / Quality Rating</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: "excellent", label: "🌟 Excellent" },
                    { id: "good", label: "👍 Good" },
                    { id: "fair", label: "👌 Fair" },
                    { id: "poor", label: "⚠️ Poor" },
                    { id: "terrible", label: "🚫 Terrible" },
                    { id: "unrated", label: "⚪ Unrated" }
                  ].map((r) => {
                    const isSel = (outcomeData.rating || "unrated") === r.id;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setOutcomeData({ ...outcomeData, rating: r.id })}
                        className={`px-2 py-1.5 rounded-lg text-xs font-medium border text-center transition-all ${
                          isSel
                            ? "bg-orange-50 border-orange-400 text-orange-700 font-bold ring-2 ring-orange-500/20"
                            : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        {r.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Follow-up Date/Time */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Schedule Next Follow-up (Optional)</label>
                <input
                  type="datetime-local"
                  value={outcomeData.nextFollowupDate}
                  onChange={(e) => setOutcomeData({ ...outcomeData, nextFollowupDate: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                />
              </div>

              {/* Call Notes */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Call Notes & Action Items</label>
                <textarea
                  value={outcomeData.notes}
                  onChange={(e) => setOutcomeData({ ...outcomeData, notes: e.target.value })}
                  placeholder="e.g. Spoke with Warehouse Manager John. Expressed interest in Melbourne-Sydney interstate rates. Wants quote on Monday."
                  className="w-full h-24 px-3 py-2 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500/20 resize-none"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowOutcomeModal(false)}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveOutcome}
                  className="flex-1 py-2.5 bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold rounded-xl shadow-sm"
                >
                  Save Call Log
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL: ADD SINGLE TARGET COMPANY ────────────────────────── */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[999] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm">Add Target Company</h3>
                <p className="text-xs text-slate-400">Add a company prospect to the cold calling queue</p>
              </div>
              <button onClick={() => setShowAddModal(false)} className="text-slate-400 hover:text-white p-1">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleAddSingleLead} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Company Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Apex Manufacturing Pty Ltd"
                  value={formData.companyName}
                  onChange={(e) => setFormData({ ...formData, companyName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Phone Number *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 0468 008 308"
                    value={formData.phoneNumber}
                    onChange={(e) => setFormData({ ...formData, phoneNumber: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Contact Person</label>
                  <input
                    type="text"
                    placeholder="e.g. John Smith"
                    value={formData.contactPerson}
                    onChange={(e) => setFormData({ ...formData, contactPerson: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    placeholder="john@company.com.au"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Industry / Sector</label>
                  <input
                    type="text"
                    placeholder="e.g. Wholesale / Hardware"
                    value={formData.industry}
                    onChange={(e) => setFormData({ ...formData, industry: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Suburb / City</label>
                  <input
                    type="text"
                    placeholder="e.g. Dandenong South"
                    value={formData.suburb}
                    onChange={(e) => setFormData({ ...formData, suburb: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">State</label>
                  <select
                    value={formData.state}
                    onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none"
                  >
                    <option value="VIC">VIC</option>
                    <option value="NSW">NSW</option>
                    <option value="QLD">QLD</option>
                    <option value="WA">WA</option>
                    <option value="SA">SA</option>
                    <option value="TAS">TAS</option>
                    <option value="NT">NT</option>
                    <option value="ACT">ACT</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Review / Quality Rating</label>
                <select
                  value={formData.rating}
                  onChange={(e) => setFormData({ ...formData, rating: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none"
                >
                  <option value="unrated">⚪ Unrated</option>
                  <option value="excellent">🌟 Excellent (5/5)</option>
                  <option value="good">👍 Good (4/5)</option>
                  <option value="fair">👌 Fair (3/5)</option>
                  <option value="poor">⚠️ Poor (2/5)</option>
                  <option value="terrible">🚫 Terrible (1/5)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Initial Notes</label>
                <textarea
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  placeholder="Target freight profile, pallets per week, competitor used..."
                  className="w-full h-16 px-3 py-2 border border-slate-200 rounded-xl text-xs resize-none focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold rounded-xl shadow-sm"
                >
                  Add to Queue
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Lead Stage Interactive Dropdown ──────────────────────────────────────────
function LeadStageDropdown({ 
  lead, 
  onSelectStage 
}: { 
  lead: ColdLead; 
  onSelectStage: (lead: ColdLead, status: LeadStatus) => void 
}) {
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const currentCfg = STATUS_CONFIG[lead.status] || STATUS_CONFIG.not_called;

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (open) document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [open]);

  return (
    <div className="relative inline-block text-left" ref={dropdownRef}>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer hover:shadow-xs ${currentCfg.bg} ${currentCfg.text} ${currentCfg.border}`}
        title="Click to change lead stage"
      >
        <span className={`w-1.5 h-1.5 rounded-full ${currentCfg.dot}`} />
        <span>{currentCfg.label}</span>
        <ChevronDown size={11} className="opacity-60" />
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
              const isSelected = lead.status === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onSelectStage(lead, st);
                  }}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                    isSelected ? "bg-slate-100 font-bold text-slate-900" : "hover:bg-slate-50 text-slate-700"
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

// ── Follow-Up Quick Scheduler Modal ──────────────────────────────────────────
function FollowUpQuickModal({
  isOpen,
  lead,
  onClose,
  onSchedule
}: {
  isOpen: boolean;
  lead: ColdLead | null;
  onClose: () => void;
  onSchedule: (lead: ColdLead, followupDateIso: string, notes: string) => void;
}) {
  const [dateStr, setDateStr] = useState("");
  const [notesStr, setNotesStr] = useState("");

  useEffect(() => {
    if (lead) {
      if (lead.nextFollowupDate) {
        setDateStr(lead.nextFollowupDate.slice(0, 16));
      } else {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        tomorrow.setHours(10, 0, 0, 0);
        const yyyy = tomorrow.getFullYear();
        const mm = String(tomorrow.getMonth() + 1).padStart(2, '0');
        const dd = String(tomorrow.getDate()).padStart(2, '0');
        const hh = String(tomorrow.getHours()).padStart(2, '0');
        const min = String(tomorrow.getMinutes()).padStart(2, '0');
        setDateStr(`${yyyy}-${mm}-${dd}T${hh}:${min}`);
      }
      setNotesStr(lead.followupNote || "");
    }
  }, [lead, isOpen]);

  if (!isOpen || !lead) return null;

  const setPreset = (daysOffset: number, hour: number, min: number = 0) => {
    const d = new Date();
    d.setDate(d.getDate() + daysOffset);
    d.setHours(hour, min, 0, 0);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const minStr = String(d.getMinutes()).padStart(2, '0');
    setDateStr(`${yyyy}-${mm}-${dd}T${hh}:${minStr}`);
  };

  const handleSave = () => {
    if (!dateStr) {
      toast.error("Please pick a follow-up date & time.");
      return;
    }
    const iso = new Date(dateStr).toISOString();
    onSchedule(lead, iso, notesStr);
    onClose();
  };

  // Portal to document.body: keeps this modal viewport-anchored even if an
  // ancestor ever gains a transform/filter (which would trap position:fixed).
  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[999] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150">
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div>
            <h3 className="font-bold text-sm flex items-center gap-2">
              <Calendar size={15} className="text-orange-400" />
              Schedule Follow-up Reminder
            </h3>
            <p className="text-xs text-slate-400">{lead.companyName} • {formatPhoneDisplay(lead.phoneNumber)}</p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-1">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Quick Presets */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-2">1-Click Presets</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPreset(1, 10, 0)}
                className="px-3 py-2 bg-slate-50 hover:bg-orange-50 hover:border-orange-300 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 hover:text-orange-700 text-left transition-all"
              >
                ⚡ Tomorrow 10:00 AM
              </button>
              <button
                type="button"
                onClick={() => setPreset(1, 14, 0)}
                className="px-3 py-2 bg-slate-50 hover:bg-orange-50 hover:border-orange-300 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 hover:text-orange-700 text-left transition-all"
              >
                ⚡ Tomorrow 2:00 PM
              </button>
              <button
                type="button"
                onClick={() => setPreset(2, 10, 0)}
                className="px-3 py-2 bg-slate-50 hover:bg-orange-50 hover:border-orange-300 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 hover:text-orange-700 text-left transition-all"
              >
                ⚡ In 2 Days 10:00 AM
              </button>
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  const daysToMonday = ((8 - now.getDay()) % 7) || 7;
                  setPreset(daysToMonday, 10, 0);
                }}
                className="px-3 py-2 bg-slate-50 hover:bg-orange-50 hover:border-orange-300 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 hover:text-orange-700 text-left transition-all"
              >
                ⚡ Next Monday 10:00 AM
              </button>
            </div>
          </div>

          {/* Date & Time Input */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Follow-up Date & Time</label>
            <input
              type="datetime-local"
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono focus:outline-none focus:ring-2 focus:ring-orange-500/20"
            />
          </div>

          {/* Reason / Agenda */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Follow-up Notes / Agenda</label>
            <textarea
              rows={3}
              value={notesStr}
              onChange={(e) => setNotesStr(e.target.value)}
              placeholder="e.g. Call back regarding interstate pallet quote, spoke with warehouse manager..."
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/20 resize-none"
            />
          </div>

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="flex-1 py-2.5 bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold rounded-xl shadow-sm flex items-center justify-center gap-1.5"
            >
              <Calendar size={13} />
              Save Follow-up
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ── Call History Modal & Player ──────────────────────────────────────────────
function CallHistoryModal({
  isOpen,
  lead,
  calls,
  onClose,
  onCallNow
}: {
  isOpen: boolean;
  lead: ColdLead | null;
  calls: any[];
  onClose: () => void;
  onCallNow: (lead: ColdLead) => void;
}) {
  const { user } = useAuth();
  const [playingSid, setPlayingSid] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  if (!isOpen || !lead) return null;

  const handlePlayAudio = async (call: any) => {
    const rawUrl = call.recordingUrl || call.audioUrl || `/api/twilio/recording-stream?sid=${call.recordingSid || call.sid}`;
    if (playingSid === (call.sid || call.id)) {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      setPlayingSid(null);
    } else {
      if (audioRef.current) {
        try {
          const token = user ? await user.getIdToken() : '';
          const backendUrl = getBackendUrl();
          let streamUrl = rawUrl;
          if (streamUrl.startsWith('/')) {
            streamUrl = `${backendUrl}${streamUrl}`;
          }
          if (token && !streamUrl.includes('idToken=')) {
            streamUrl = `${streamUrl}${streamUrl.includes('?') ? '&' : '?'}idToken=${encodeURIComponent(token)}`;
          }
          audioRef.current.src = streamUrl;
          audioRef.current.play().catch(e => toast.error("Could not play recording: " + (e?.message || e)));
          setPlayingSid(call.sid || call.id);
        } catch (e: any) {
          toast.error("Could not load audio recording: " + (e?.message || e));
        }
      }
    }
  };

  // Portaled for the same reason as FollowUpQuickModal (fixed-position safety).
  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[999] flex items-center justify-center p-4">
      <audio ref={audioRef} onEnded={() => setPlayingSid(null)} className="hidden" />
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden animate-in zoom-in-95 duration-150">
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div>
            <h3 className="font-bold text-sm flex items-center gap-2">
              <History size={16} className="text-orange-400" />
              Verified Call History & Recordings
            </h3>
            <p className="text-xs text-slate-400">{lead.companyName} • {formatPhoneDisplay(lead.phoneNumber)}</p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-1">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <ShieldCheck size={20} className="text-emerald-600" />
              <div>
                <p className="text-xs font-bold text-emerald-950">Verified Call History Match</p>
                <p className="text-[11px] text-emerald-700">{calls.length} verified call record(s) found in CRM history</p>
              </div>
            </div>
            <button
              onClick={() => { onClose(); onCallNow(lead); }}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-xs"
            >
              <PhoneCall size={12} />
              Call Now
            </button>
          </div>

          {calls.length === 0 ? (
            <div className="text-center py-8 text-slate-400">
              <PhoneOutgoing size={24} className="mx-auto mb-2 text-slate-300" />
              <p className="text-xs font-medium">No previous call logs recorded yet.</p>
              <p className="text-[11px] text-slate-400">Calls placed from the CRM dialer will appear here automatically.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {calls.map((call, idx) => {
                const callDate = call.timestamp || call.dateCreated;
                const durSec = parseInt(call.duration || '0', 10);
                const formatDur = durSec > 0 
                  ? `${Math.floor(durSec / 60)}m ${durSec % 60}s` 
                  : (call.duration || '00:00');
                const isPlaying = playingSid === (call.sid || call.id);

                return (
                  <div key={call.sid || call.id || idx} className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl flex items-center justify-between gap-3 hover:bg-slate-100/70 transition-colors">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-800">
                          {callDate ? new Date(callDate).toLocaleString('en-AU', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Unknown date'}
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-slate-200 text-slate-700">
                          {call.direction || 'outbound'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-3">
                        <span>Rep: <strong>{call.agent || call.userName || 'Sales Team'}</strong></span>
                        <span>Duration: <strong>{formatDur}</strong></span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {(call.recordingUrl || call.audioUrl || call.recordingSid) && (
                        <button
                          type="button"
                          onClick={() => handlePlayAudio(call)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                            isPlaying 
                              ? 'bg-rose-600 text-white' 
                              : 'bg-orange-50 text-orange-700 border border-orange-200 hover:bg-orange-100'
                          }`}
                        >
                          {isPlaying ? <Pause size={12} /> : <Play size={12} />}
                          {isPlaying ? 'Pause' : 'Play Audio'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

// ── 5. EXCEL & CSV BULK LEAD IMPORTER COMPONENT ──────────────────────────────
function ExcelBulkLeadImporter({ onImportComplete }: { onImportComplete: () => void }) {
  const { user } = useAuth();
  const { teamMembers } = useRole();

  const [parsedRows, setParsedRows] = useState<any[]>([]);
  const [columnMapping, setColumnMapping] = useState({
    companyName: "Company Name",
    contactPerson: "Contact Person",
    phoneNumber: "Phone",
    email: "Email",
    industry: "Industry",
    suburb: "Suburb",
    state: "State",
    notes: "Notes"
  });
  const [availableHeaders, setAvailableHeaders] = useState<string[]>([]);
  const [fileName, setFileName] = useState("");
  const [assignedTo, setAssignedTo] = useState(user?.uid || "");
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    const reader = new FileReader();

    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws, { header: 1 });

        if (data.length < 2) {
          toast.error("The file does not contain enough data rows.");
          return;
        }

        const headers = (data[0] as string[]).map(h => String(h || "").trim());
        setAvailableHeaders(headers);

        const rows = data.slice(1).map((r: any) => {
          const rowObj: Record<string, any> = {};
          headers.forEach((h, idx) => {
            rowObj[h] = r[idx] !== undefined ? String(r[idx]).trim() : "";
          });
          return rowObj;
        });

        setParsedRows(rows);

        // Smart auto-mapping
        const newMapping = { ...columnMapping };
        headers.forEach(h => {
          const hl = h.toLowerCase();
          if (hl.includes("company") || hl.includes("business") || hl.includes("account")) newMapping.companyName = h;
          if (hl.includes("contact") || hl.includes("name") || hl.includes("person")) newMapping.contactPerson = h;
          if (hl.includes("phone") || hl.includes("mobile") || hl.includes("tel") || hl.includes("direct")) newMapping.phoneNumber = h;
          if (hl.includes("email") || hl.includes("mail")) newMapping.email = h;
          if (hl.includes("industry") || hl.includes("sector") || hl.includes("category")) newMapping.industry = h;
          if (hl.includes("suburb") || hl.includes("city") || hl.includes("town")) newMapping.suburb = h;
          if (hl.includes("state")) newMapping.state = h;
          if (hl.includes("note") || hl.includes("comment") || hl.includes("remark")) newMapping.notes = h;
        });
        setColumnMapping(newMapping);

        toast.success(`Loaded ${rows.length} records from ${file.name}!`);
      } catch (err: any) {
        console.error("Error parsing spreadsheet:", err);
        toast.error("Failed to parse file: " + err.message);
      }
    };

    reader.readAsBinaryString(file);
  };

  const handleExecuteImport = async () => {
    if (parsedRows.length === 0) return;
    setIsImporting(true);
    setImportProgress(0);

    try {
      const now = new Date().toISOString();
      const assignedMember = teamMembers?.find(m => m.uid === assignedTo);
      let successCount = 0;

      for (let i = 0; i < parsedRows.length; i++) {
        const row = parsedRows[i];
        const companyName = row[columnMapping.companyName] || "Unnamed Company";
        const phone = row[columnMapping.phoneNumber];

        if (!phone) continue;

        await addDoc(collection(db, "cold_calling_leads"), {
          companyName,
          contactPerson: row[columnMapping.contactPerson] || "",
          phoneNumber: String(phone).trim(),
          email: row[columnMapping.email] || "",
          industry: row[columnMapping.industry] || "General Freight",
          suburb: row[columnMapping.suburb] || "",
          state: row[columnMapping.state] || "VIC",
          notes: row[columnMapping.notes] || "",
          status: "not_called",
          assignedTo: assignedTo || null,
          assignedToName: assignedMember?.name || user?.displayName || user?.email?.split('@')[0] || 'Unassigned',
          assignedToEmail: assignedMember?.email || user?.email || '',
          totalCallsMade: 0,
          createdAt: now,
          updatedAt: now
        });

        successCount++;
        setImportProgress(Math.round(((i + 1) / parsedRows.length) * 100));
      }

      toast.success(`Successfully imported ${successCount} leads into the cold calling queue! 🚀`);
      onImportComplete();
    } catch (err: any) {
      console.error("Import error:", err);
      toast.error("Import stopped: " + err.message);
    } finally {
      setIsImporting(false);
    }
  };

  const downloadSampleCsv = () => {
    const csvContent = [
      'Company Name,Contact Person,Phone,Email,Industry,Suburb,State,Notes',
      'Apex Timber Pty Ltd,David Miller,+61468008308,david@apextimber.com.au,Building Materials,Dandenong,VIC,Needs 4 pallets/wk to Sydney',
      'Pacific Logistics Group,Sarah Chen,0412345678,sarah@pacificlog.com.au,Manufacturing,Tullamarine,VIC,Looking for express freight rates',
      'Melbourne Steel Fabrications,Mark Taylor,0498765432,mark@melbsteel.com.au,Heavy Industrial,Laverton,VIC,Interstate machinery shipments'
    ].join('\n');

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", "sample_cold_calling_leads.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-5">
        <div>
          <h2 className="text-base font-bold text-slate-900">Bulk Lead Importer (Excel & CSV)</h2>
          <p className="text-xs text-slate-500 mt-0.5">Upload lists of companies, freight targets, or supplier directories.</p>
        </div>
        <button
          onClick={downloadSampleCsv}
          className="text-xs text-orange-600 hover:text-orange-700 font-bold flex items-center gap-1.5"
        >
          <Download size={13} />
          Download Sample Template (.CSV)
        </button>
      </div>

      {/* Upload Zone */}
      {parsedRows.length === 0 ? (
        <div
          onClick={() => fileInputRef.current?.click()}
          className="border-2 border-dashed border-slate-200 hover:border-orange-500 bg-slate-50/50 hover:bg-orange-50/30 rounded-2xl p-10 text-center cursor-pointer transition-all space-y-3"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx, .xls, .csv"
            onChange={handleFileUpload}
            className="hidden"
          />
          <div className="w-14 h-14 rounded-2xl bg-orange-100 text-orange-600 mx-auto flex items-center justify-center shadow-xs">
            <FileSpreadsheet size={28} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-800">Click to upload or drag & drop Excel / CSV</p>
            <p className="text-xs text-slate-400 mt-1">Supports Microsoft Excel (.xlsx, .xls) and Comma-Separated (.csv)</p>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex items-center justify-between bg-orange-50 border border-orange-200 p-4 rounded-xl">
            <div className="flex items-center gap-3">
              <FileSpreadsheet size={24} className="text-orange-600" />
              <div>
                <p className="text-xs font-bold text-slate-900">{fileName}</p>
                <p className="text-[11px] text-slate-500">{parsedRows.length} rows parsed and ready</p>
              </div>
            </div>
            <button
              onClick={() => { setParsedRows([]); setFileName(""); }}
              className="text-xs text-slate-500 hover:text-rose-600 font-medium"
            >
              Choose Different File
            </button>
          </div>

          {/* Column Mapping Grid */}
          <div>
            <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3">Map Spreadsheet Columns</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200/80">
              {Object.keys(columnMapping).map((key) => (
                <div key={key}>
                  <label className="block text-[11px] font-bold text-slate-600 capitalize mb-1">
                    {key.replace(/([A-Z])/g, " $1")}
                  </label>
                  <select
                    value={(columnMapping as any)[key]}
                    onChange={(e) => setColumnMapping({ ...columnMapping, [key]: e.target.value })}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none"
                  >
                    <option value="">— Ignore —</option>
                    {availableHeaders.map(h => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>

          {/* Assignment & Execution */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-slate-100 pt-5">
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <span className="text-xs font-bold text-slate-700">Assign all leads to:</span>
              <select
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none"
              >
                <option value={user?.uid || ""}>Myself ({user?.displayName || user?.email?.split('@')[0] || "Current User"})</option>
                {teamMembers?.map(m => (
                  <option key={m.uid} value={m.uid}>{m.name}</option>
                ))}
              </select>
            </div>

            <button
              onClick={handleExecuteImport}
              disabled={isImporting}
              className="w-full sm:w-auto px-6 py-2.5 bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs rounded-xl shadow-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isImporting ? (
                <>
                  <RefreshCw size={14} className="animate-spin" />
                  <span>Importing ({importProgress}%)...</span>
                </>
              ) : (
                <>
                  <Check size={14} />
                  <span>Import {parsedRows.length} Leads to Queue</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 6. ADMIN EMPLOYEE TRACKER & PERFORMANCE DASHBOARD ────────────────────────
function AdminEmployeeCallTracker({
  teamMembers,
  callLogs,
  leads
}: {
  teamMembers: any[];
  callLogs: any[];
  leads: ColdLead[];
}) {
  const [timeRange, setTimeRange] = useState<"today" | "week" | "month" | "all">("today");

  const teamMemberMap = useMemo(() => {
    return Object.fromEntries((teamMembers || []).map(m => [m.uid, m.name]));
  }, [teamMembers]);

  const filteredCalls = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().split("T")[0];

    return callLogs.filter(call => {
      if (!call.timestamp) return false;
      const callDate = new Date(call.timestamp);

      if (timeRange === "today") {
        return call.timestamp.startsWith(todayStr);
      }
      if (timeRange === "week") {
        const oneWeekAgo = new Date();
        oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
        return callDate >= oneWeekAgo;
      }
      if (timeRange === "month") {
        const oneMonthAgo = new Date();
        oneMonthAgo.setDate(oneMonthAgo.getDate() - 30);
        return callDate >= oneMonthAgo;
      }
      return true;
    });
  }, [callLogs, timeRange]);

  // Aggregate stats per team member
  const repStats = useMemo(() => {
    return teamMembers.map(member => {
      const memberCalls = filteredCalls.filter(c => c.userId === member.uid || c.agent === member.name);
      const memberLeads = leads.filter(l => l.assignedTo === member.uid);
      
      const interested = memberLeads.filter(l => l.status === "interested").length;
      const converted = memberLeads.filter(l => l.status === "converted").length;
      const followups = memberLeads.filter(l => l.status === "followup_required").length;

      return {
        member,
        totalCalls: memberCalls.length,
        interested,
        converted,
        followups,
        assignedLeadsCount: memberLeads.length
      };
    });
  }, [teamMembers, filteredCalls, leads]);

  return (
    <div className="space-y-6 font-sans">
      
      {/* Time Range Bar */}
      <div className="flex items-center justify-between bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Sales Rep Performance & Call Ledger</h2>
          <p className="text-xs text-slate-500">Track dials, call volume, interested leads, and conversions by employee.</p>
        </div>

        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
          {(["today", "week", "month", "all"] as const).map(range => (
            <button
              key={range}
              onClick={() => setTimeRange(range)}
              className={`px-3 py-1 text-xs font-bold rounded-lg capitalize transition-all ${
                timeRange === range ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-900"
              }`}
            >
              {range === "today" ? "Today" : range === "week" ? "Past 7 Days" : range === "month" ? "This Month" : "All Time"}
            </button>
          ))}
        </div>
      </div>

      {/* Rep Leaderboard Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {repStats.map(({ member, totalCalls, interested, converted, assignedLeadsCount }) => (
          <div key={member.uid} className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-orange-100 text-orange-700 flex items-center justify-center font-bold text-sm">
                  {member.name?.slice(0, 2).toUpperCase() || "SR"}
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm leading-none">{member.name}</h3>
                  <span className="text-[11px] text-slate-400 font-medium">{member.role?.replace("_", " ") || "Sales Rep"}</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 p-2.5 rounded-xl border border-slate-100">
              <div>
                <span className="text-[10px] text-slate-400 font-bold uppercase">Calls</span>
                <p className="text-base font-black text-slate-800 mt-0.5">{totalCalls}</p>
              </div>
              <div>
                <span className="text-[10px] text-emerald-600 font-bold uppercase">Warm</span>
                <p className="text-base font-black text-emerald-600 mt-0.5">{interested}</p>
              </div>
              <div>
                <span className="text-[10px] text-purple-600 font-bold uppercase">Won</span>
                <p className="text-base font-black text-purple-600 mt-0.5">{converted}</p>
              </div>
            </div>

            <div className="text-[11px] text-slate-500 flex items-center justify-between pt-1 border-t border-slate-100">
              <span>Assigned Pool: <strong>{assignedLeadsCount} leads</strong></span>
              <span className="font-mono text-slate-400">{member.assignedNumber || "No DID"}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Detailed Call Log Audit Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-bold text-xs uppercase tracking-wider text-slate-500">Live Call Activity Stream</h3>
          <span className="text-xs text-slate-400">{filteredCalls.length} calls in selected period</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                <th className="py-2.5 px-4">Time</th>
                <th className="py-2.5 px-4">Sales Rep</th>
                <th className="py-2.5 px-4">Contact / Phone</th>
                <th className="py-2.5 px-4">Duration</th>
                <th className="py-2.5 px-4">Call Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredCalls.slice(0, 50).map((call, idx) => (
                <tr key={call.id || idx} className="hover:bg-slate-50/60">
                  <td className="py-3 px-4 font-mono text-slate-500 whitespace-nowrap">
                    {new Date(call.timestamp).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </td>
                  <td className="py-3 px-4 font-bold text-slate-800 whitespace-nowrap">
                    {call.agent || call.userName || (call.userId && teamMemberMap[call.userId]) || 'Sales Rep'}
                  </td>
                  <td className="py-3 px-4 font-mono font-bold text-slate-900">
                    {formatPhoneDisplay(call.phoneNumber || call.number || "—")}
                  </td>
                  <td className="py-3 px-4 text-slate-600 font-mono">
                    {call.duration || "00:00"}
                  </td>
                  <td className="py-3 px-4 text-slate-600 max-w-xs truncate">
                    {call.notes || <span className="text-slate-400 italic">No notes recorded</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
