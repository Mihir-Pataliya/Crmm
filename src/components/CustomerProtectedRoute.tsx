import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';

interface Props {
  children: React.ReactNode;
}

export default function CustomerProtectedRoute({ children }: Props) {
  const { user, loading: authLoading } = useAuth();
  const { role, loading: roleLoading } = useRole();

  if (authLoading || (user && roleLoading)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Checking your customer account…
      </div>
    );
  }

  if (!user) return <Navigate to="/customer/login" replace />;
  if (role !== 'customer') return <Navigate to="/login" replace />;

  return <>{children}</>;
}
