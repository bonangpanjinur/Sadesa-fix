import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useUserRoles } from '@/hooks/useUserRoles';
import { useAdminPageAccess } from '@/hooks/useAdminPageAccess';
import { isAdminDashboardPath } from '@/lib/adminPageAccess';
import type { AppRole } from '@/types/auth';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { isValidIndonesianPhone } from '@/lib/phoneValidation';

interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRoles?: AppRole[];
  redirectTo?: string;
  exclusiveRegistration?: boolean;
  allowBumdesStoreRegistration?: boolean;
}

export function ProtectedRoute({ 
  children, 
  allowedRoles,
  redirectTo = '/auth',
  exclusiveRegistration = false,
  allowBumdesStoreRegistration = false,
}: ProtectedRouteProps) {
  const { user, loading: authLoading } = useAuth();
  const { roles, loading: rolesLoading, merchantRoleRecoveryLoading, hasAnyRole } = useUserRoles();
  const location = useLocation();
  const isAdminDashboardRoute = isAdminDashboardPath(location.pathname);
  const hasAdminDashboardRole = hasAnyRole(['admin', 'super_admin']);
  const adminPageAccess = useAdminPageAccess(isAdminDashboardRoute && !hasAdminDashboardRole);
  const posRouteRoles: AppRole[] = ['admin', 'merchant'];
  const isPOSRoute = location.pathname === '/pos' || location.pathname.startsWith('/pos/');
  const isMerchantWorkspaceRoute = location.pathname === '/merchant'
    || location.pathname.startsWith('/merchant/');
  const isCourierWorkspaceRoute = location.pathname === '/courier'
    || location.pathname.startsWith('/courier/');
  const requiresApprovedMerchant = isMerchantWorkspaceRoute && location.pathname !== '/merchant';
  const addressUserId = user?.id;
  const requiredRoles = allowedRoles
    ?? (isPOSRoute ? posRouteRoles : isMerchantWorkspaceRoute ? ['merchant'] : undefined);
  const routeRequiredRoles = requiredRoles
    ?? (isCourierWorkspaceRoute ? ['courier'] : undefined);
  const registeredBusinessRole = roles.find((role) => ['merchant', 'courier', 'service_provider'].includes(role));
  const isAuthorizedBumdesStoreRegistration = allowBumdesStoreRegistration
    && location.pathname === '/register/merchant'
    && Boolean(new URLSearchParams(location.search).get('bumdes_id')?.trim())
    && hasAnyRole(['admin', 'admin_desa']);
  const [merchantAccessLoading, setMerchantAccessLoading] = useState(false);
  const [merchantAccessAllowed, setMerchantAccessAllowed] = useState(true);
  const [serviceProviderAccessLoading, setServiceProviderAccessLoading] = useState(false);
  const [serviceProviderAccessAllowed, setServiceProviderAccessAllowed] = useState(false);
  const [addressStatus, setAddressStatus] = useState<'checking' | 'complete' | 'incomplete' | 'error'>('checking');
  const requiresAddressCompletion = Boolean(addressUserId)
    && location.pathname !== '/account'
    && location.pathname !== '/profile';

  useEffect(() => {
    if (!addressUserId || !requiresAddressCompletion) {
      setAddressStatus('complete');
      return;
    }

    let cancelled = false;
    setAddressStatus('checking');
    void supabase
      .from('profiles')
      .select('province_id, city_id, district_id, village_id, phone')
      .eq('user_id', addressUserId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.warn('Unable to verify required profile address:', error);
          setAddressStatus('error');
          return;
        }
        const phoneComplete = !data || !Object.prototype.hasOwnProperty.call(data, 'phone') || isValidIndonesianPhone(data.phone || '');
        setAddressStatus(data?.province_id && data?.city_id && data?.district_id && data?.village_id && phoneComplete
          ? 'complete'
          : 'incomplete');
      });

    return () => { cancelled = true; };
  }, [addressUserId, requiresAddressCompletion]);

  useEffect(() => {
    if (!requiresApprovedMerchant || !user || rolesLoading || !roles.includes('merchant')) {
      setMerchantAccessLoading(false);
      setMerchantAccessAllowed(true);
      return;
    }

    let cancelled = false;
    setMerchantAccessLoading(true);

    void supabase
      .from('merchants')
      .select('registration_status, status')
      .eq('user_id', user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        const allowed = !error
          && data?.registration_status === 'APPROVED'
          && data.status === 'ACTIVE';
        setMerchantAccessAllowed(allowed);
        setMerchantAccessLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [location.pathname, requiresApprovedMerchant, roles, rolesLoading, user]);

  const isServiceProviderWorkspaceRoute = location.pathname === '/services/provider'
    || location.pathname.startsWith('/services/provider-')
    || location.pathname === '/services/provider/payout';

  useEffect(() => {
    if (!isServiceProviderWorkspaceRoute || !user || rolesLoading) {
      setServiceProviderAccessLoading(false);
      setServiceProviderAccessAllowed(roles.includes('service_provider'));
      return;
    }
    if (roles.includes('service_provider')) {
      setServiceProviderAccessAllowed(true);
      setServiceProviderAccessLoading(false);
      return;
    }
    let cancelled = false;
    setServiceProviderAccessLoading(true);
    void supabase
      .from('service_profiles')
      .select('id,verification_status,is_active')
      .eq('provider_id', user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        const canUseWorkspace = Boolean(data) && (
          data.verification_status === 'PENDING'
          || (data.verification_status === 'VERIFIED' && data.is_active)
        );
        setServiceProviderAccessAllowed(!error && canUseWorkspace);
        setServiceProviderAccessLoading(false);
      });
    return () => { cancelled = true; };
  }, [isServiceProviderWorkspaceRoute, roles, rolesLoading, user]);

  // Show loading while checking auth state
  const waitingForRequiredRoles = (Boolean(routeRequiredRoles?.length) && rolesLoading)
    || (isMerchantWorkspaceRoute && !roles.includes('merchant') && merchantRoleRecoveryLoading)
    || merchantAccessLoading
    || serviceProviderAccessLoading
    || adminPageAccess.loading;

  if (authLoading || waitingForRequiredRoles || (requiresAddressCompletion && addressStatus === 'checking')) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">Memuat...</p>
        </div>
      </div>
    );
  }

  // Redirect to auth if not logged in
  if (!user) {
    return <Navigate to={redirectTo} state={{ from: location }} replace />;
  }

  if (requiresAddressCompletion && addressStatus === 'incomplete') {
    return <Navigate to="/account?completeAddress=1" state={{ from: location, reason: 'profile_address_required' }} replace />;
  }

  if (exclusiveRegistration && registeredBusinessRole && !isAuthorizedBumdesStoreRegistration) {
    const destination = registeredBusinessRole === 'merchant'
      ? '/merchant'
      : registeredBusinessRole === 'courier'
        ? '/courier'
        : '/services/provider-history';
    return <Navigate to={destination} replace state={{ from: location, reason: 'business_role_already_registered' }} />;
  }

  // If specific roles are required, check them
  if (routeRequiredRoles && routeRequiredRoles.length > 0) {
    const hasAdminRouteAccess = isAdminDashboardRoute
      && (hasAdminDashboardRole || adminPageAccess.canAccess(location.pathname));
    if (!hasAnyRole(routeRequiredRoles) && !hasAdminRouteAccess && !(isServiceProviderWorkspaceRoute && serviceProviderAccessAllowed)) {
      // User doesn't have required role - redirect to appropriate dashboard
      return <Navigate to="/unauthorized" replace />;
    }
  }

  if (requiresApprovedMerchant && !merchantAccessAllowed) {
    return <Navigate to="/merchant" state={{ from: location, reason: 'merchant_not_active' }} replace />;
  }

  return <>{children}</>;
}
