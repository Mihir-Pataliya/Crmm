import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useRole, type UserRole } from '../contexts/RoleContext';
import { toast } from '../lib/toast';
import { useEffect, useState } from 'react';
import GodLevelLoader from './GodLevelLoader';
import { canAccessInternalCRM } from '../lib/customerManagement';

interface Props {
  children: React.ReactNode;
  allowedRoles?: UserRole[];
}

// Check if initial 3D boot sequence already completed in this browser tab
const checkSessionBooted = (): boolean => {
  try {
    return sessionStorage.getItem('crm_initial_boot_done') === 'true';
  } catch {
    return false;
  }
};

export default function ProtectedRoute({ children, allowedRoles }: Props) {
  const { user, loading: authLoading } = useAuth();
  const { role, loading: roleLoading } = useRole();
  const [bootSequenceDone, setBootSequenceDone] = useState(checkSessionBooted);
  const [forcedReady, setForcedReady] = useState(checkSessionBooted);

  // Hard maximum circuit breaker: Dismiss GodLevelLoader after at most 2.5s
  useEffect(() => {
    if (bootSequenceDone) return;

    const bootTimer = setTimeout(() => {
      setBootSequenceDone(true);
      setForcedReady(true);
      try {
        sessionStorage.setItem('crm_initial_boot_done', 'true');
      } catch {
        // Session storage can be unavailable in restricted browser contexts.
      }
    }, 2500);

    return () => clearTimeout(bootTimer);
  }, [bootSequenceDone]);

  // If user state is not resolved yet and time has not elapsed
  const dataStillLoading = (authLoading || roleLoading) && !forcedReady;
  const isBooting = !forcedReady && (!bootSequenceDone || dataStillLoading);

  useEffect(() => {
    if (!isBooting && user && role && allowedRoles && !allowedRoles.includes(role)) {
      toast.error('Access Denied: You do not have permission to view this page.');
    }
  }, [isBooting, user, role, allowedRoles]);

  if (isBooting) {
    return <GodLevelLoader />;
  }

  if (user && roleLoading) {
    return <GodLevelLoader />;
  }

  // Not logged in -> send to login page
  if (!user && !authLoading) {
    return <Navigate to="/login" replace />;
  }

  if (user && role === 'customer') {
    return <Navigate to="/login" replace />;
  }

  if (user && role && !canAccessInternalCRM(role)) {
    return <Navigate to="/login" replace />;
  }

  // Role restriction check
  if (allowedRoles && role && !allowedRoles.includes(role)) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}
