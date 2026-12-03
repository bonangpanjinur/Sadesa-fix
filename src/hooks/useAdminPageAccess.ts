import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { canAccessAdminPage, type RolePageAccess } from '@/lib/adminPageAccess';
import { useUserRoles } from '@/hooks/useUserRoles';
import type { AppRole } from '@/types/auth';

interface AdminPageAccessState {
  permissions: RolePageAccess[];
  loading: boolean;
  error: string | null;
  canAccess: (path: string) => boolean;
}

const PRIVILEGED_ROLES: AppRole[] = ['admin', 'super_admin'];

/** Loads route-level grants from the database; Supabase RLS/RPC remains authoritative for data and writes. */
export function useAdminPageAccess(enabled = true): AdminPageAccessState {
  const { user } = useAuth();
  const { roles, loading: rolesLoading } = useUserRoles();
  const [permissions, setPermissions] = useState<RolePageAccess[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rolesKey = roles.join(',');
  const isPrivileged = roles.some((role) => PRIVILEGED_ROLES.includes(role));
  const requestKey = `${user?.id ?? 'anonymous'}:${rolesKey}`;
  const needsLookup = enabled && Boolean(user) && !rolesLoading && roles.length > 0 && !isPrivileged;

  useEffect(() => {
    if (!needsLookup || !user) return;
    let cancelled = false;
    setError(null);
    void supabase
      .from('admin_role_page_access')
      .select('role, page_path')
      .then(({ data, error: queryError }) => {
        if (cancelled) return;
        setPermissions(queryError ? [] : (data ?? []) as RolePageAccess[]);
        setError(queryError?.message ?? null);
        setLoadedKey(requestKey);
      });
    return () => { cancelled = true; };
  }, [needsLookup, requestKey, user]);

  const userRoles = useMemo(() => roles as AppRole[], [roles]);
  const canAccess = (path: string) => canAccessAdminPage(userRoles, permissions, path);

  return {
    permissions,
    loading: needsLookup && loadedKey !== requestKey,
    error,
    canAccess,
  };
}
