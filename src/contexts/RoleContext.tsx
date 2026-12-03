/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { db, collection, getDocs, doc } from '../lib/firebase';
import { getDoc, setDoc } from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { TEAM_CONFIG } from '../config/teamConfig';

// ─── Types ────────────────────────────────────────────────────────────────────
export type UserRole = 'admin' | 'it_admin' | 'team_lead' | 'sales_rep' | 'support_agent' | 'viewer' | 'customer';

export interface TeamMember {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  teamLeadId?: string;
  status: 'active' | 'inactive';
  createdAt: string;
  invitedBy?: string;
  assignedNumber?: string;
  phoneExtension?: string;
}

interface RoleContextType {
  role: UserRole | null;
  loading: boolean;
  isAdmin: boolean;
  isTeamLead: boolean;
  isSalesRep: boolean;
  isSupportAgent: boolean;
  isViewer: boolean;
  isITAdmin: boolean;
  canSeeAllData: boolean;         // admin + team_lead (own team) + it_admin
  myTeamMemberIds: string[];      // UIDs this user can see data for
  myTeamLeadId?: string;          // THIS user's teamLeadId
  teamMembers: TeamMember[];      // all team members (admin) or own team (team_lead)
  refreshRole: () => void;
}

const RoleContext = createContext<RoleContextType | null>(null);

// Canonical fallback roster for instant offline/quota-tolerant availability
export const CANONICAL_TEAM_MEMBERS: TeamMember[] = [
  { uid: 'heoZG83yAsbVzcS7MQoe4CciHE32', email: 'natasha@humefreight.com.au', name: 'Natasha', role: 'sales_rep', status: 'active', createdAt: '2026-01-01T00:00:00Z', assignedNumber: '+61468086400' },
  { uid: '6jIHGmNddCWpkmI8Nhxw9PT4DIE3', email: 'sales@humefreight.com.au', name: 'Carwyn', role: 'sales_rep', status: 'active', createdAt: '2026-01-01T00:00:00Z', assignedNumber: '+61482086541' },
  { uid: 'dh9SiuW5kAh1XFrObhMCbxeRkmA3', email: 'bookings@humefreight.com.au', name: 'Bookings', role: 'team_lead', status: 'active', createdAt: '2026-01-01T00:00:00Z', assignedNumber: '+61468008308' },
  { uid: 'i9s07c19SwWmybKsU31kAWMOXkw2', email: 'operations@humefreight.com.au', name: 'Sam', role: 'support_agent', status: 'active', createdAt: '2026-01-01T00:00:00Z', assignedNumber: '+61468008008' },
  { uid: 'gy9cThP0Y3O4lENZjY45fdM2KG32', email: 'foram@humefreight.com.au', name: 'Foram', role: 'sales_rep', status: 'active', createdAt: '2026-01-01T00:00:00Z', assignedNumber: '+61485078008' },
  { uid: 'mEshWa7yAsbVzcS7MQoe4CciHE32', email: 'meshwa@humefreight.com.au', name: 'Meshwa', role: 'sales_rep', status: 'active', createdAt: '2026-01-01T00:00:00Z', assignedNumber: '+61495108008' },
  { uid: 'i3FO2AOzUgZwtCgiCvlbaJA6QbF3', email: 'admin@humefreight.com.au', name: 'Admin', role: 'admin', status: 'active', createdAt: '2026-01-01T00:00:00Z', assignedNumber: '+61361635013' },
  { uid: 'LIELG2TLUpSbLHDoaCMlb1wi7ec2', email: 'vishwakarmaankur128@gmail.com', name: 'Admin', role: 'admin', status: 'active', createdAt: '2026-01-01T00:00:00Z', assignedNumber: '+61361635013' }
];

export const ADMIN_EMAILS = ['admin@humefreight.com.au', 'vishwakarmaankur128@gmail.com'];

export function resolveInstantRole(email?: string | null): UserRole {
  if (!email) return 'sales_rep';
  const clean = email.toLowerCase().trim();
  if (TEAM_CONFIG[clean]?.role) {
    return TEAM_CONFIG[clean].role;
  }
  if (ADMIN_EMAILS.includes(clean)) {
    return 'admin';
  }
  try {
    const cached = localStorage.getItem(`crm_role_${clean}`);
    if (cached) return cached as UserRole;
  } catch {}
  return 'sales_rep';
}

// ─── Provider ─────────────────────────────────────────────────────────────────
export function RoleProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  
  // Instant synchronous role resolution — never blocks or hangs on initial render
  const initialRole = resolveInstantRole(user?.email);
  const [role, setRole] = useState<UserRole | null>(user ? initialRole : null);
  const [loading, setLoading] = useState(false);
  const [resolvedUserId, setResolvedUserId] = useState<string | null>(null);
  const [myTeamMemberIds, setMyTeamMemberIds] = useState<string[]>(() => {
    if (!user) return [];
    if (initialRole === 'admin' || initialRole === 'it_admin') {
      return CANONICAL_TEAM_MEMBERS.map(m => m.uid);
    }
    return [user.uid];
  });
  const [myTeamLeadId, setMyTeamLeadId] = useState<string | undefined>();
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>(CANONICAL_TEAM_MEMBERS);
  const [refreshTick, setRefreshTick] = useState(0);

  const refreshRole = () => setRefreshTick(t => t + 1);

  useEffect(() => {
    if (!user) {
      setRole(null);
      setLoading(false);
      setMyTeamMemberIds([]);
      setTeamMembers([]);
      setResolvedUserId(null);
      return;
    }

    // Set static role immediately
    const immediateRole = resolveInstantRole(user.email);
    setRole(immediateRole);
    setLoading(true);

    if (user.email) {
      try {
        localStorage.setItem(`crm_role_${user.email.toLowerCase().trim()}`, immediateRole);
      } catch {}
    }

    let isCancelled = false;

    const loadRoleAsync = async () => {
      // Safety timeout promise: abort waiting after 1200ms
      const timeoutPromise = new Promise<null>((_, reject) => 
        setTimeout(() => reject(new Error('timeout')), 1200)
      );

      try {
        const tokenResult = await Promise.race([
          user.getIdTokenResult(),
          timeoutPromise,
        ]).catch(() => null);
        const tokenRole = tokenResult?.claims.role;
        if (tokenRole === 'customer') {
          setRole('customer');
        }

        // 1. Read user profile from Firestore with strict timeout
        const userDocRef = doc(db, 'users', user.uid);
        const userSnap = await Promise.race([
          getDoc(userDocRef),
          timeoutPromise
        ]).catch(() => null);

        let myRole: UserRole = tokenRole === 'customer' ? 'customer' : immediateRole;

        if (userSnap && userSnap.exists && userSnap.exists()) {
          const data = userSnap.data();
          myRole = (data.role as UserRole) || immediateRole;
          if (data.teamLeadId && !isCancelled) {
            setMyTeamLeadId(data.teamLeadId);
            // @ts-ignore
            window.__TEAM_LEAD_ID__ = data.teamLeadId || null;
          }
        } else {
          // Profile creation in background (never blocks UI)
          const config = user.email ? TEAM_CONFIG[user.email.toLowerCase()] : null;
          setDoc(userDocRef, {
            uid: user.uid,
            name: config?.name || user.displayName || user.email?.split('@')[0] || 'User',
            email: user.email || '',
            role: config?.role || immediateRole,
            assignedNumber: config?.assignedNumber || '',
            status: 'active',
            createdAt: new Date().toISOString(),
          }, { merge: true }).catch(() => {});
        }

        // Honor TEAM_CONFIG role override
        const cfg = user.email ? TEAM_CONFIG[user.email.toLowerCase()] : null;
        if (cfg?.role) {
          myRole = cfg.role;
        }

        // Force admin role only for verified admin allowlist emails
        const cleanEmail = (user.email || '').toLowerCase().trim();
        if (ADMIN_EMAILS.includes(cleanEmail)) {
          myRole = 'admin';
        }

        if (!isCancelled) {
          setRole(myRole);
        }

        // 2. Fetch team members with strict timeout
        const usersSnap = await Promise.race([
          getDocs(collection(db, 'users')),
          timeoutPromise
        ]).catch(() => null);

        if (usersSnap && usersSnap.docs && usersSnap.docs.length > 0 && !isCancelled) {
          const fetchedMembers = usersSnap.docs
            .filter((member) => member.data().role !== 'customer')
            .map(d => ({ uid: d.id, ...d.data() } as TeamMember));
          setTeamMembers(fetchedMembers);

          if (myRole === 'admin' || myRole === 'it_admin') {
            setMyTeamMemberIds(fetchedMembers.map(m => m.uid));
          } else if (myRole === 'team_lead') {
            const reports = fetchedMembers.filter(m => m.teamLeadId === user.uid);
            setMyTeamMemberIds([user.uid, ...reports.map(m => m.uid)]);
          } else {
            setMyTeamMemberIds([user.uid]);
          }
        } else if (!isCancelled) {
          if (myRole === 'admin' || myRole === 'it_admin') {
            setMyTeamMemberIds(CANONICAL_TEAM_MEMBERS.map(m => m.uid));
          } else {
            setMyTeamMemberIds([user.uid]);
          }
        }
      } catch (err) {
        console.warn('[RoleContext] Non-blocking role sync notice:', err);
      } finally {
        if (!isCancelled) {
          setLoading(false);
          setResolvedUserId(user.uid);
        }
      }
    };

    loadRoleAsync();

    return () => {
      isCancelled = true;
    };
  }, [user, refreshTick]);

  const isAdmin        = role === 'admin';
  const isTeamLead     = role === 'team_lead';
  const isSalesRep     = role === 'sales_rep';
  const isSupportAgent = role === 'support_agent';
  const isViewer       = role === 'viewer';
  const isITAdmin      = role === 'it_admin';
  const canSeeAllData  = isAdmin || isTeamLead || isITAdmin;

  return (
    <RoleContext.Provider value={{
      role, loading: loading || (!!user && resolvedUserId !== user.uid),
      isAdmin, isTeamLead, isSalesRep, isSupportAgent, isViewer, isITAdmin,
      canSeeAllData, myTeamMemberIds, myTeamLeadId, teamMembers, refreshRole,
    }}>
      {children}
    </RoleContext.Provider>
  );
}

// ─── Hook ─────────────────────────────────────────────────────────────────────
export function useRole() {
  const ctx = useContext(RoleContext);
  if (!ctx) throw new Error('useRole must be used inside RoleProvider');
  return ctx;
}
