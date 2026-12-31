import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { ThemeProvider } from "next-themes";
import { CartProvider } from "@/contexts/CartContext";
import { AuthProvider } from "@/contexts/AuthContext";
import { useAuth } from "@/contexts/AuthContext";
import { useRestockNotification } from "@/hooks/useRestockNotification";
import { useMerchantOrderAlarm } from "@/hooks/useMerchantOrderAlarm";
import { useCourierOrderAlarm } from "@/hooks/useCourierOrderAlarm";
import { PWAProvider } from "@/hooks/PWAProvider";
import { WhitelabelProvider } from "@/contexts/WhitelabelContext";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { DashboardRoute } from "@/components/auth/DashboardRoute";
import { InstallBanner } from "@/components/pwa/InstallBanner";
import { SEO } from "@/components/common/SEO";
import { FeatureTour } from "@/components/onboarding/FeatureTour";
import { OfflineIndicator } from "@/components/pwa/OfflineIndicator";
import { UpdatePrompt } from "@/components/pwa/UpdatePrompt";
import { PublicFooter } from "@/components/layout/PublicFooter";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { SplashScreen } from "@/components/common/SplashScreen";
import { AudioPermissionModal } from "@/components/audio/AudioPermissionModal";
import { POSProvider } from "./contexts/POSContext";
import { POSAccessRoute } from "@/components/pos/posPermissions";
import { MerchantQrisApplicationAccessGate } from '@/components/merchant/MerchantQrisApplicationAccessGate';
import { logUnhandledErrors, reportObservability } from '@/lib/observability';
import { getRedirectPathForRoles } from '@/types/auth';
import { supabase } from '@/integrations/supabase/client';
import {
  PwaFileHandlerPage,
  PwaProtocolHandlerPage,
  PwaShareTargetPage,
} from "./pages/PwaCapabilityPage";
import MaintenancePage from "./pages/MaintenancePage";

// Lazy-load semua halaman agar bundle awal kecil (P2-02)
// Pages
const Index = lazy(() => import("./pages/Index"));
const ProductsPage = lazy(() => import("./pages/ProductsPage"));
const ProductDetail = lazy(() => import("./pages/ProductDetail"));
const TourismPage = lazy(() => import("./pages/TourismPage"));
const TourismDetail = lazy(() => import("./pages/TourismDetail"));
const CartPage = lazy(() => import("./pages/CartPage"));
const CheckoutPage = lazy(() => import("./pages/CheckoutPage"));
const PaymentConfirmationPage = lazy(() => import("./pages/PaymentConfirmationPage"));
const GdcQrisPaymentPage = lazy(() => import("./pages/GdcQrisPaymentPage"));
const TransportQrisPaymentPage = lazy(() => import("./pages/TransportQrisPaymentPage"));
const GuestOrderStatusPage = lazy(() => import("./pages/GuestOrderStatusPage"));
const SearchResultsPage = lazy(() => import("./pages/SearchResultsPage"));
const OrdersPage = lazy(() => import("./pages/OrdersPage"));
const AccountPage = lazy(() => import("./pages/AccountPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const SavedAddressesPage = lazy(() => import("./pages/SavedAddressesPage"));
const AuthPage = lazy(() => import("./pages/AuthPage"));
const ForgotPasswordPage = lazy(() => import("./pages/ForgotPasswordPage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const RegisterPage = lazy(() => import("./pages/RegisterPage"));
const RegisterVillagePage = lazy(() => import("./pages/RegisterVillagePage"));
const RegisterMerchantPage = lazy(() => import("./pages/RegisterMerchantPage"));
const RegisterCourierPage = lazy(() => import("./pages/RegisterCourierPage"));
const NotFound = lazy(() => import("./pages/NotFound"));
const CourierDashboardPage = lazy(() => import("./pages/CourierDashboardPage"));
const CourierEarningsPage = lazy(() => import("./pages/courier/CourierEarningsPage"));
const CourierDepositPage = lazy(() => import("./pages/courier/CourierDepositPage"));
const CourierQrisApplicationPage = lazy(() => import("./pages/courier/CourierQrisApplicationPage"));
const CourierCommissionWalletPage = lazy(() => import("./pages/CommissionWalletPage").then((m) => ({ default: m.CourierCommissionWalletPage })));
const OrderTrackingPage = lazy(() => import("./pages/OrderTrackingPage"));
const UnauthorizedPage = lazy(() => import("./pages/UnauthorizedPage"));
const VillageDetailPage = lazy(() => import("./pages/VillageDetailPage"));
const MerchantSlugResolver = lazy(() => import("./pages/MerchantSlugResolver"));
const ShopsPage = lazy(() => import("./pages/ShopsPage"));
const BumdesDirectoryPage = lazy(() => import("./pages/BumdesDirectoryPage"));
const BumdesAdminPage = lazy(() => import("./pages/bumdes/BumdesAdminPage"));
const InstallPage = lazy(() => import("./pages/InstallPage"));
const HelpPage = lazy(() => import("./pages/HelpPage"));
const AboutPage = lazy(() => import("./pages/AboutPage"));
const CheckoutInfoPage = lazy(() => import("./pages/CheckoutInfoPage"));
const TransactionPolicyPage = lazy(() => import("./pages/TransactionPolicyPage"));
const PricingPage = lazy(() => import("./pages/PricingPage"));
const PrivacyPolicyPage = lazy(() => import("./pages/PrivacyPolicyPage"));
const AccountDeletionPage = lazy(() => import("./pages/AccountDeletionPage"));
const TermsPage = lazy(() => import("./pages/TermsPage"));
const EmailConfirmationPage = lazy(() => import("./pages/EmailConfirmationPage"));
const RecentlyViewedPage = lazy(() => import("./pages/buyer/RecentlyViewedPage"));
const AdminSystemHealthPage = lazy(() => import("./pages/admin/AdminSystemHealthPage"));

// Admin Pages
const AdminDashboardPage = lazy(() => import("./pages/admin/AdminDashboardPage"));
const AdminChatPage = lazy(() => import("./pages/admin/AdminChatPage"));
const AdminSettingsPage = lazy(() => import("./pages/admin/AdminSettingsPage"));
const AdminMerchantDetailPage = lazy(() => import("./pages/admin/AdminMerchantDetailPage"));
const AdminMerchantsPage = lazy(() => import("./pages/admin/AdminMerchantsPage"));
const AdminServiceProvidersPage = lazy(() => import("./pages/admin/AdminServiceProvidersPage"));
const AdminQrisApplicationsPage = lazy(() => import("./pages/admin/AdminQrisApplicationsPage"));
const AdminVillagesPage = lazy(() => import("./pages/admin/AdminVillagesPage"));
const AdminVillageTourismDashboardPage = lazy(() => import("./pages/admin/AdminVillageTourismDashboardPage"));
const AdminVillageDetailPage = lazy(() => import("./pages/admin/AdminVillageDetailPage"));
const AdminCouriersPage = lazy(() => import("./pages/admin/AdminCouriersPage"));
const AdminPromotionsPage = lazy(() => import("./pages/admin/AdminPromotionsPage"));
const AdminCodesPage = lazy(() => import("./pages/admin/AdminCodesPage"));
const AdminOrdersPage = lazy(() => import("./pages/admin/AdminOrdersPage"));
const AdminUsersPage = lazy(() => import("./pages/admin/AdminUsersPage"));
const AdminUserGeographyPage = lazy(() => import("./pages/admin/AdminUserGeographyPage"));
const AdminReportsPage = lazy(() => import("./pages/admin/AdminReportsPage"));
const AdminVisitorAnalyticsPage = lazy(() => import("./pages/admin/AdminVisitorAnalyticsPage"));
const AdminRefundsPage = lazy(() => import("./pages/admin/AdminRefundsPage"));
const AdminApprovalCenterPage = lazy(() => import("./pages/admin/AdminApprovalCenterPage"));
const AdminDisputeCenterPage = lazy(() => import("./pages/admin/AdminDisputeCenterPage"));
const AdminServiceDisputesPage = lazy(() => import("./pages/admin/AdminServiceDisputesPage"));
const AdminLogsPage = lazy(() => import("./pages/admin/AdminLogsPage"));
const AdminPayoutRequestsPage = lazy(() => import("./pages/admin/AdminPayoutRequestsPage"));
const AdminPaymentHistoryPage = lazy(() => import("./pages/admin/AdminPaymentHistoryPage"));
const AdminGdcTransactionHistoryPage = lazy(() => import("./pages/admin/AdminGdcTransactionHistoryPage"));
const AdminHalalManagementPage = lazy(() => import("./pages/admin/AdminHalalManagementPage"));
const AdminHalalRegulationPage = lazy(() => import("./pages/admin/AdminHalalRegulationPage"));
const AdminWalletCommissionPage = lazy(() => import("./pages/admin/AdminWalletCommissionPage"));
const AdminCommissionSettingsPage = lazy(() => import("./pages/admin/AdminCommissionSettingsPage"));
const AdminReferralCommissionsPage = lazy(() => import("./pages/admin/AdminReferralCommissionsPage"));
const AdminVerifikatorCommissionsPage = lazy(() => import("./pages/admin/AdminVerifikatorCommissionsPage"));
const AdminVerifierCommercePage = lazy(() => import("./pages/admin/AdminVerifierCommercePage"));
const AdminFinancePage = lazy(() => import("./pages/admin/AdminFinancePage"));
const AdminVillageFinancePage = lazy(() => import("./pages/admin/AdminVillageFinancePage"));
const AdminCourierFinancePage = lazy(() => import("./pages/admin/AdminCourierFinancePage"));
const AdminServiceFinancePage = lazy(() => import("./pages/admin/AdminServiceFinancePage"));
const AdminServicesPage = lazy(() => import("./pages/admin/AdminServicesPage"));
const AdminServiceOperationsPage = lazy(() => import("./pages/admin/AdminServiceOperationsPage"));
const AdminBannersPage = lazy(() => import("./pages/admin/AdminBannersPage"));
const AdminBroadcastPage = lazy(() => import("./pages/admin/AdminBroadcastPage"));
const AdminRolesPage = lazy(() => import("./pages/admin/AdminRolesPage"));
const AdminRoleAccessPage = lazy(() => import("./pages/admin/AdminRoleAccessPage"));
const AdminVerifikatorTeamsPage = lazy(() => import("./pages/admin/AdminVerifikatorTeamsPage"));
const AdminBackupPage = lazy(() => import("./pages/admin/AdminBackupPage"));
const AdminCategoriesPage = lazy(() => import("./pages/admin/AdminCategoriesPage"));
const AdminServiceCategoriesPage = lazy(() => import("./pages/admin/AdminServiceCategoriesPage"));
const AdminServiceRequirementsPage = lazy(() => import("./pages/admin/AdminServiceRequirementsPage"));
const AdminServiceCatalogDashboardPage = lazy(() => import("./pages/admin/AdminServiceCatalogDashboardPage"));
const AdminVerifikatorWithdrawalsPage = lazy(() => import("./pages/admin/AdminVerifikatorWithdrawalsPage"));
const AdminPOSPage = lazy(() => import("./pages/admin/AdminPOSPage"));
const AdminRidesPage = lazy(() => import("./pages/admin/AdminRidesPage"));
const AdminOjekDashboardPage = lazy(() => import("./pages/admin/AdminOjekDashboardPage"));
const AdminOjekSettingsPage = lazy(() => import("./pages/admin/AdminOjekSettingsPage"));
const AdminKomisiPage = lazy(() => import("./pages/admin/AdminKomisiPage"));
const AdminAuditLogPage = lazy(() => import("./pages/admin/AdminAuditLogPage"));
const AdminWhatsAppPage = lazy(() => import("./pages/admin/AdminWhatsAppPage"));
const AdminApiKeysPage = lazy(() => import("./pages/admin/AdminApiKeysPage"));
const AdminPushNotificationPage = lazy(() => import("./pages/admin/AdminPushNotificationPage"));
const AdminPushMonitoringPage = lazy(() => import("./pages/admin/AdminPushMonitoringPage"));
const AdminMealRecommendationsPage = lazy(() => import("./pages/admin/AdminMealRecommendationsPage"));
const AdminPushSubscribersPage = lazy(() => import("./pages/admin/AdminPushSubscribersPage"));
const AdminPwaDevicesPage = lazy(() => import("./pages/admin/AdminPwaDevicesPage"));
const AdminLoginActivityPage = lazy(() => import("./pages/admin/AdminLoginActivityPage"));
const AdminOrderFraudBlocksPage = lazy(() => import("./pages/admin/AdminOrderFraudBlocksPage"));
const AdminCashbackPage = lazy(() => import("./pages/admin/AdminCashbackPage"));
const AdminIklanPage = lazy(() => import("./pages/admin/AdminIklanPage"));
const AdminTourismAdsPage = lazy(() => import("./pages/admin/AdminTourismAdsPage"));
const AdminIklanLaporanPage = lazy(() => import("./pages/admin/AdminIklanLaporanPage"));
const AdminRealtimeDashboardPage = lazy(() => import("./pages/admin/AdminRealtimeDashboardPage"));
const AdminSupportTicketsPage = lazy(() => import("./pages/admin/AdminSupportTicketsPage"));
const AdminSEOPage = lazy(() => import("./pages/admin/AdminSEOPage"));
const AdminExpeditionProvidersPage = lazy(() => import("./pages/admin/AdminExpeditionProvidersPage"));
const AdminShippingRatesPage = lazy(() => import("./pages/admin/AdminShippingRatesPage"));
const AdminShippingApprovalPage = lazy(() => import("./pages/admin/AdminShippingApprovalPage"));
const BuyerSupportPage = lazy(() => import("./pages/buyer/BuyerSupportPage"));
const ServicesPage = lazy(() => import("./pages/ServicesPage"));
const ServiceOfferingDetailsPage = lazy(() => import("./pages/ServiceOfferingDetailsPage"));
const ServiceRequestsPage = lazy(() => import("./pages/ServiceRequestsPage"));
const ServiceProviderDashboardPage = lazy(() => import("./pages/ServiceProviderDashboardPage"));
const ServiceProviderRequestDetailPage = lazy(() => import("./pages/ServiceProviderRequestDetailPage"));
const ServiceProviderHistoryPage = lazy(() => import("./pages/ServiceProviderHistoryPage"));
const ServiceProviderPayoutPage = lazy(() => import("./pages/ServiceProviderPayoutPage"));
const ServiceProviderListingsPage = lazy(() => import("./pages/ServiceProviderListingsPage"));
const ServiceProviderRegistrationPage = lazy(() => import("./pages/ServiceProviderRegistrationPage"));
const AdminServiceOfferingsPage = lazy(() => import("./pages/admin/AdminServiceOfferingsPage"));
const AdminServiceReviewsPage = lazy(() => import("./pages/admin/AdminServiceReviewsPage"));
const ServiceProviderDetailPage = lazy(() => import("./pages/ServiceProviderDetailPage"));

// Courier Pages
const CourierHistoryPage = lazy(() => import("./pages/courier/CourierHistoryPage"));
const CourierWithdrawalPage = lazy(() => import("./pages/courier/CourierWithdrawalPage"));
const CourierChatPage = lazy(() => import("./pages/courier/CourierChatPage"));
const CourierRidesPage = lazy(() => import("./pages/courier/CourierRidesPage"));
const CourierDeliveryPage = lazy(() => import("./pages/courier/CourierDeliveryPage"));
const CourierPerformaPage = lazy(() => import("./pages/courier/CourierPerformaPage"));
const CourierSlipPage = lazy(() => import("./pages/courier/CourierSlipPage"));
const DriverStorePage = lazy(() => import("./pages/StorePage").then(({ DriverStorePage }) => ({ default: DriverStorePage })));

// Ride Pages
const RideBookingPage = lazy(() => import("./pages/ride/RideBookingPage"));
const RideTrackingPage = lazy(() => import("./pages/ride/RideTrackingPage"));
const RideHistoryPage = lazy(() => import("./pages/ride/RideHistoryPage"));
const TransportServicesPage = lazy(() => import("./pages/transport/TransportServicesPage"));
const CourierBookingPage = lazy(() => import("./pages/transport/CourierBookingPage"));

// Verifikator Pages
const VerifikatorDashboardPage = lazy(() => import("./pages/verifikator/VerifikatorDashboardPage"));
const VerifikatorTeamPage = lazy(() => import("./pages/verifikator/VerifikatorTeamPage"));
const VerifikatorMerchantsPage = lazy(() => import("./pages/verifikator/VerifikatorMerchantsPage"));
const VerifikatorCouriersPage = lazy(() => import("./pages/verifikator/VerifikatorCouriersPage"));
const VerifikatorServiceProvidersPage = lazy(() => import("./pages/verifikator/VerifikatorServiceProvidersPage"));
const VerifikatorEarningsPage = lazy(() => import("./pages/verifikator/VerifikatorEarningsPage"));
const VerifikatorKasReportPage = lazy(() => import("./pages/verifikator/VerifikatorKasReportPage"));
const VerifikatorEkonomiPage = lazy(() => import("./pages/verifikator/VerifikatorEkonomiPage"));
const VerifikatorEventPage = lazy(() => import("./pages/verifikator/VerifikatorEventPage"));
const VerifikatorShippingRatesPage = lazy(() => import("./pages/verifikator/VerifikatorShippingRatesPage"));

// Merchant Pages
const MerchantDashboardPage = lazy(() => import("./pages/merchant/MerchantDashboardPage"));
const MerchantProductsPage = lazy(() => import("./pages/merchant/MerchantProductsPage"));
const MerchantProductDetailPage = lazy(() => import("./pages/merchant/MerchantProductDetailPage"));
const MerchantOrdersPage = lazy(() => import("./pages/merchant/MerchantOrdersPage"));
const MerchantSettingsPage = lazy(() => import("./pages/merchant/MerchantSettingsPage"));
const MerchantAnalyticsPage = lazy(() => import("./pages/merchant/MerchantAnalyticsPage"));
const MerchantReviewsPage = lazy(() => import("./pages/merchant/MerchantReviewsPage"));
const MerchantPromoPage = lazy(() => import("./pages/merchant/MerchantPromoPage"));
const MerchantWithdrawalPage = lazy(() => import("./pages/merchant/MerchantWithdrawalPage"));
const MerchantFlashSalePage = lazy(() => import("./pages/merchant/MerchantFlashSalePage"));
const MerchantVouchersPage = lazy(() => import("./pages/merchant/MerchantVouchersPage"));
const MerchantScheduledPromoPage = lazy(() => import("./pages/merchant/MerchantScheduledPromoPage"));
const MerchantVisitorStatsPage = lazy(() => import("./pages/merchant/MerchantVisitorStatsPage"));
const MerchantChatPage = lazy(() => import("./pages/merchant/MerchantChatPage"));
const MerchantStorePage = lazy(() => import("./pages/StorePage").then(({ MerchantStorePage }) => ({ default: MerchantStorePage })));
const MerchantRefundsPage = lazy(() => import("./pages/merchant/MerchantRefundsPage"));
const MerchantPOSSubscribePage = lazy(() => import("./pages/merchant/MerchantPOSSubscribePage"));
const MerchantDuesPage = lazy(() => import("./pages/merchant/MerchantDuesPage"));
const MerchantNotifikasiWAPage = lazy(() => import("./pages/merchant/MerchantNotifikasiWAPage"));
const MerchantImportExportPage = lazy(() => import("./pages/merchant/MerchantImportExportPage"));
const MerchantFulfillmentPage = lazy(() => import("./pages/merchant/MerchantFulfillmentPage"));
const MerchantPriceBookPage = lazy(() => import("./pages/merchant/MerchantPriceBookPage"));
const MerchantLoyaltyRulesPage = lazy(() => import("./pages/merchant/MerchantLoyaltyRulesPage"));
const MerchantInsightPage = lazy(() => import("./pages/merchant/MerchantInsightPage"));
const MerchantIklanPage = lazy(() => import("./pages/merchant/MerchantIklanPage"));
const MerchantGalleryPage = lazy(() => import("./pages/merchant/MerchantGalleryPage"));
const MerchantFinancePage = lazy(() => import("./pages/merchant/MerchantFinancePage"));
const MerchantFinancialStatementPage = lazy(() => import("./pages/merchant/MerchantFinancialStatementPage"));
const MerchantStockPage = lazy(() => import("./pages/merchant/MerchantStockPage"));
const MerchantBundlePage = lazy(() => import("./pages/merchant/MerchantBundlePage"));
const MerchantPreOrderPage = lazy(() => import("./pages/merchant/MerchantPreOrderPage"));
const MerchantGrosirPage = lazy(() => import("./pages/merchant/MerchantGrosirPage"));
const MerchantPajakPage = lazy(() => import("./pages/merchant/MerchantPajakPage"));
const DesaDonasiPage = lazy(() => import("./pages/desa/DesaDonasiPage"));
const QRPayConfirmPage = lazy(() => import("./pages/QRPayConfirmPage"));
const MenuPublicPage = lazy(() => import("./pages/MenuPublicPage"));
const OrderStatusPage = lazy(() => import("./pages/OrderStatusPage"));

// POS SaaS Pages
const POSSetupPage = lazy(() => import("./pages/pos/POSSetupPage"));
const POSKasirPage = lazy(() => import("./pages/pos/POSKasirPage"));
const POSTransaksiPage = lazy(() => import("./pages/pos/POSTransaksiPage"));
const POSKategoriPage = lazy(() => import("./pages/pos/POSKategoriPage"));
const POSCustomerPage = lazy(() => import("./pages/pos/POSCustomerPage"));
const POSSupplierPage = lazy(() => import("./pages/pos/POSSupplierPage"));
const POSHutangPage = lazy(() => import("./pages/pos/POSHutangPage"));
const POSGudangPage = lazy(() => import("./pages/pos/POSGudangPage"));
const POSStokPage = lazy(() => import("./pages/pos/POSStokPage"));
const POSLaporanPage = lazy(() => import("./pages/pos/POSLaporanPage"));
const POSPenggunaPage = lazy(() => import("./pages/pos/POSPenggunaPage"));
const POSPengaturanPage = lazy(() => import("./pages/pos/POSPengaturanPage"));
const POSReturPage = lazy(() => import("./pages/pos/POSReturPage"));
const POSPembelianPage = lazy(() => import("./pages/pos/POSPembelianPage"));
const POSKasPage = lazy(() => import("./pages/pos/POSKasPage"));
const POSLaporanLabaRugiPage = lazy(() => import("./pages/pos/POSLaporanLabaRugiPage"));
const POSLaporanKasirPage = lazy(() => import("./pages/pos/POSLaporanKasirPage"));
const POSLaporanStokPage = lazy(() => import("./pages/pos/POSLaporanStokPage"));
const POSLaporanCashflowPage = lazy(() => import("./pages/pos/POSLaporanCashflowPage"));
const POSAnalitikPage = lazy(() => import("./pages/pos/POSAnalitikPage"));
const POSAnalitikProdukPage = lazy(() => import("./pages/pos/POSAnalitikProdukPage"));
const POSAkuntansiPage = lazy(() => import("./pages/pos/POSAkuntansiPage"));
const POSTransferStokPage = lazy(() => import("./pages/pos/POSTransferStokPage"));
const POSLaporanOutletPage = lazy(() => import("./pages/pos/POSLaporanOutletPage"));
const POSAuditPage = lazy(() => import("./pages/pos/POSAuditPage"));
const POSOfflineConflictPage = lazy(() => import("./pages/pos/POSOfflineConflictPage"));
const POSAksesPage = lazy(() => import("./pages/pos/POSAksesPage"));
const POSPromosiPage = lazy(() => import("./pages/pos/POSPromosiPage"));
const POSLoyaltyPage = lazy(() => import("./pages/pos/POSLoyaltyPage"));
const POSIntegrasiPage = lazy(() => import("./pages/pos/POSIntegrasiPage"));
const POSBahanBakuPage = lazy(() => import("./pages/pos/POSBahanBakuPage"));
const POSResepPage = lazy(() => import("./pages/pos/POSResepPage"));
const POSMejaPage = lazy(() => import("./pages/pos/POSMejaPage"));
const POSKDSPage = lazy(() => import("./pages/pos/POSKDSPage"));
const POSJadwalPage = lazy(() => import("./pages/pos/POSJadwalPage"));
const POSAbsensiPage = lazy(() => import("./pages/pos/POSAbsensiPage"));
const POSPenggajianPage = lazy(() => import("./pages/pos/POSPenggajianPage"));
const POSHutangPiutangPage = lazy(() => import("./pages/pos/POSHutangPiutangPage"));
const POSTargetOmzetPage = lazy(() => import("./pages/pos/POSTargetOmzetPage"));
const POSHargaPage = lazy(() => import("./pages/pos/POSHargaPage"));
const POSMenuQRPage = lazy(() => import("./pages/pos/POSMenuQRPage"));

function LegacyPOSRedirect() {
  const location = useLocation();
  const targetPath = location.pathname === '/pos'
    ? '/merchant'
    : location.pathname.replace(/^\/pos(?=\/|$)/, '/merchant/pos');
  useEffect(() => {
    reportObservability('navigation', 'legacy_pos_redirect', 'info', {
      sourcePath: location.pathname,
      targetPath,
      hasQuery: Boolean(location.search),
    });
  }, [location.pathname, location.search, targetPath]);
  return <Navigate to={`${targetPath}${location.search}`} replace state={{ fromLegacyRoute: true }} />;
}

// Desa Pages
const DesaDashboardPage = lazy(() => import("./pages/desa/DesaDashboardPage"));
const DesaChatPage = lazy(() => import("./pages/desa/DesaChatPage"));
const DesaMerchantPage = lazy(() => import("./pages/desa/DesaMerchantPage"));
const DesaBumdesPage = lazy(() => import("./pages/desa/DesaBumdesPage"));
const DesaBumdesFinancialPage = lazy(() => import("./pages/desa/DesaBumdesFinancialPage"));
const DesaBumdesPayoutPage = lazy(() => import("./pages/desa/DesaBumdesPayoutPage"));
const DesaTourismPage = lazy(() => import("./pages/desa/DesaTourismPage"));
const DesaTourismAdsPage = lazy(() => import("./pages/desa/DesaTourismAdsPage"));
const DesaEkonomiPage = lazy(() => import("./pages/desa/DesaEkonomiPage"));
const DesaEventPage = lazy(() => import("./pages/desa/DesaEventPage"));
const DesaKeanggotaanPage = lazy(() => import("./pages/desa/DesaKeanggotaanPage"));
const DesaBroadcastPage = lazy(() => import("./pages/desa/DesaBroadcastPage"));
const DesaPetaPage = lazy(() => import("./pages/desa/DesaPetaPage"));
const DesaLaporanWisataPage = lazy(() => import("./pages/desa/DesaLaporanWisataPage"));
// P3: Admin Desa & Ekosistem Wisata
const DesaProfilPage = lazy(() => import("./pages/desa/DesaProfilPage"));
const DesaPaketWisataPage = lazy(() => import("./pages/desa/DesaPaketWisataPage"));
const DesaPemanduPage = lazy(() => import("./pages/desa/DesaPemanduPage"));
const DesaLaporanKeuanganPage = lazy(() => import("./pages/desa/DesaLaporanKeuanganPage"));
const DesaReferralEarningsPage = lazy(() => import("./pages/desa/DesaReferralEarningsPage"));

// P3: Buyer Tourism Booking
const TourismBookingPage = lazy(() => import("./pages/buyer/TourismBookingPage"));
const TourismBookingsPage = lazy(() => import("./pages/buyer/TourismBookingsPage"));

// Buyer Pages
const CashbackPage = lazy(() => import("./pages/buyer/CashbackPage"));
const ReferralPage = lazy(() => import("./pages/buyer/ReferralPage"));
const SubscriptionPage = lazy(() => import("./pages/buyer/SubscriptionPage"));
const ReviewsPage = lazy(() => import("./pages/buyer/ReviewsPage"));
const WishlistPage = lazy(() => import("./pages/buyer/WishlistPage"));
const MyReviewsPage = lazy(() => import("./pages/buyer/MyReviewsPage"));
const MerchantReviewPage = lazy(() => import("./pages/buyer/MerchantReviewPage"));
const BuyerChatPage = lazy(() => import("./pages/buyer/BuyerChatPage"));
const FlashSalePage = lazy(() => import("./pages/buyer/FlashSalePage"));
const ProductComparePage = lazy(() => import("./pages/buyer/ProductComparePage"));
const LoyaltyPage = lazy(() => import("./pages/buyer/LoyaltyPage"));
const VoucherPage = lazy(() => import("./pages/buyer/VoucherPage"));
const RekomendasisPage = lazy(() => import("./pages/buyer/RekomendasisPage"));
const DisputePage = lazy(() => import("./pages/buyer/DisputePage"));
const InvoicePage = lazy(() => import("./pages/InvoicePage"));

// Notifications
const NotificationsPage = lazy(() => import("./pages/NotificationsPage"));

// QueryClient dengan konfigurasi cache optimal (P3-02)
function stringifyQueryKey(queryKey: readonly unknown[]) {
  try {
    return JSON.stringify(queryKey).slice(0, 240);
  } catch {
    return '[unserializable-query-key]';
  }
}

function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  // One bounded retry is enough for transient network failures. Repeating a
  // failed request three times makes a slow/offline screen feel hung and can
  // amplify Supabase outages across every mounted query.
  if (failureCount >= 1) return false;
  if (!error || typeof error !== 'object') return true;
  const candidate = error as { status?: unknown; code?: unknown };
  const status = typeof candidate.status === 'number' ? candidate.status : null;
  const code = typeof candidate.code === 'string' ? candidate.code : '';
  if ((status !== null && status >= 400 && status < 500) || code === '42501' || code === 'PGRST116') return false;
  return true;
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      reportObservability('data', 'query_failed', 'error', {
        queryKey: stringifyQueryKey(query.queryKey),
        source: 'react-query',
      }, error);
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      reportObservability('data', 'mutation_failed', 'error', {
        mutationKey: stringifyQueryKey(mutation.options.mutationKey || []),
        source: 'react-query',
      }, error);
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 300_000,
      retry: shouldRetryQuery,
      // Keep route changes cache-first. Pages that need live data opt in
      // explicitly with their own refetch settings or realtime subscriptions.
      refetchOnMount: false,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
    },
  },
});

// Keep the deliberate home-navigation entries for browser Back during this
// app session, but do not trust a persisted history.state after a fresh load.
const manualHomeNavigationKeys = new Set<string>();

// Fallback loading saat lazy load
const PageLoading = () => (
  <div className="min-h-screen flex items-center justify-center bg-background">
    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600" />
  </div>
);

// Handle 404 redirect from hosting fallback
function RedirectHandler() {
  const location = useLocation();
  const navigate = useNavigate();
  
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const redirectPath = params.get('redirect');
    if (redirectPath) {
      navigate(decodeURIComponent(redirectPath), { replace: true });
    }
  }, [location.search, navigate]);
  
  return null;
}

// S3-05: Restok wishlist notification (inside auth context)
function RestockNotificationHandler() {
  const { roles } = useAuth();
  useRestockNotification(roles.includes('buyer'));
  return null;
}

function OrderAlarmHandler() {
  const { user, isMerchant, isCourier } = useAuth();
  useMerchantOrderAlarm(isMerchant ? user?.id : undefined);
  useCourierOrderAlarm(isCourier ? user?.id : undefined);
  return null;
}

function ObservabilityBootstrap() {
  useEffect(() => logUnhandledErrors(), []);
  return null;
}

function HomeRoute() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const { user, roles, loading, rolesLoading, merchantRoleRecoveryLoading } = useAuth();
  const addressUserId = user?.id;
  const [addressStatus, setAddressStatus] = useState<'checking' | 'complete' | 'incomplete' | 'error'>('checking');
  const skipRoleRedirect = (location.state as { skipRoleRedirect?: boolean } | null)?.skipRoleRedirect === true;
  const isManualHomeNavigation = manualHomeNavigationKeys.has(location.key)
    || (skipRoleRedirect && navigationType !== 'POP');
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  // Signup confirmation and password recovery can both use a PKCE `code`.
  // Recovery links are sent directly to /reset-password, so only legacy
  // recovery callbacks that land on the home route need redirecting here.
  const isRecoveryCallback = hash.get('type') === 'recovery';

  useEffect(() => {
    if (skipRoleRedirect && navigationType !== 'POP') {
      manualHomeNavigationKeys.add(location.key);
    }
  }, [location.key, navigationType, skipRoleRedirect]);
  useEffect(() => {
    if (!addressUserId) {
      setAddressStatus('complete');
      return;
    }

    let cancelled = false;
    setAddressStatus('checking');
    void supabase
      .from('profiles')
      .select('province_id, city_id, district_id, village_id')
      .eq('user_id', addressUserId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.warn('Unable to verify profile address on home route:', error);
          setAddressStatus('error');
          return;
        }
        setAddressStatus(data?.province_id && data?.city_id && data?.district_id && data?.village_id
          ? 'complete'
          : 'incomplete');
      });

    return () => { cancelled = true; };
  }, [addressUserId]);

  if (isRecoveryCallback) {
    return <Navigate to={`/reset-password${location.search}${location.hash}`} replace />;
  }
  if (loading || (user && (rolesLoading || merchantRoleRecoveryLoading))) return <PageLoading />;
  if (user && addressStatus === 'checking') return <PageLoading />;
  if (user && addressStatus === 'incomplete') {
    return <Navigate to="/account?completeAddress=1" state={{ reason: 'profile_address_required' }} replace />;
  }
  if (user && !isManualHomeNavigation) {
    const dashboardPath = getRedirectPathForRoles(roles);
    if (dashboardPath !== '/') return <Navigate to={dashboardPath} replace />;
  }
  return <Index />;
}

function ScrollToTop() {
  const { pathname, search } = useLocation();

  useEffect(() => {
    const resetScroll = () => {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      document.querySelectorAll<HTMLElement>('main, .overflow-y-auto').forEach((element) => {
        element.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      });
    };

    resetScroll();
    const frame = window.requestAnimationFrame(resetScroll);
    return () => window.cancelAnimationFrame(frame);
  }, [pathname, search]);

  return null;
}

function RouteTransition({ children }: { children: ReactNode }) {
  // Page-level motion remains lazy-loaded with the page that uses it. Keeping
  // route transitions as a plain wrapper avoids shipping framer-motion on
  // every initial navigation.
  return <div className="min-h-full">{children}</div>;
}

function CheckoutRoute() {
  return <CheckoutPage />;
}

const App = () => (
  <ThemeProvider attribute="class" defaultTheme="light" forcedTheme="light">
    <SplashScreen>
      <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AuthProvider>
          <OrderAlarmHandler />
          <WhitelabelProvider>
            <POSProvider>
            <CartProvider>
              <PWAProvider>
              <Toaster />
              <Sonner />
              <AudioPermissionModal />
              <OfflineIndicator />
              <RestockNotificationHandler />
              <ObservabilityBootstrap />
              <BrowserRouter>
                <RedirectHandler />
                <ScrollToTop />
                <SEO />
                <InstallBanner />
                <UpdatePrompt />
              <Suspense fallback={<PageLoading />}>
              <RouteTransition>
              <MerchantQrisApplicationAccessGate>
              <Routes>
              {/* Public routes */}
              {/* Maintenance mode: keep registration routes available below. */}
              <Route path="/" element={<MaintenancePage />} />
              <Route path="/products" element={<ProductsPage />} />
              <Route path="/product/:id" element={<ProductDetail />} />
              <Route path="/tourism" element={<TourismPage />} />
              <Route path="/tourism/:id" element={<TourismDetail />} />
              <Route path="/tourism/booking/:packageId" element={
                <ProtectedRoute>
                  <TourismBookingPage />
                </ProtectedRoute>
              } />
              <Route path="/tourism/bookings" element={
                <ProtectedRoute>
                  <TourismBookingsPage />
                </ProtectedRoute>
              } />
              <Route path="/village/:id" element={<VillageDetailPage />} />
              <Route path="/merchant/:slugOrId" element={<MerchantSlugResolver />} />
              <Route path="/shops" element={<ShopsPage />} />
              <Route path="/bumdes" element={<BumdesDirectoryPage />} />
              <Route path="/bumdes/admin" element={<ProtectedRoute><BumdesAdminPage /></ProtectedRoute>} />
              <Route path="/bumdes/admin/products" element={<ProtectedRoute><BumdesAdminPage /></ProtectedRoute>} />
              <Route path="/bumdes/admin/orders" element={<ProtectedRoute><BumdesAdminPage /></ProtectedRoute>} />
              <Route path="/search" element={<SearchResultsPage />} />
              <Route path="/auth" element={<AuthPage />} />
              {/* T-04: Redirect alias URL login yang umum */}
              <Route path="/login" element={<Navigate to="/auth" replace />} />
              <Route path="/auth/login" element={<Navigate to="/auth" replace />} />
              <Route path="/masuk" element={<Navigate to="/auth" replace />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/register" element={
                <ProtectedRoute>
                  <RegisterPage />
                </ProtectedRoute>
              } />
              <Route path="/register/village" element={
                <ProtectedRoute>
                  <RegisterVillagePage />
                </ProtectedRoute>
              } />
              <Route path="/register/merchant" element={
                <ProtectedRoute exclusiveRegistration allowBumdesStoreRegistration>
                  <RegisterMerchantPage />
                </ProtectedRoute>
              } />
              <Route path="/register/courier" element={
                <ProtectedRoute exclusiveRegistration>
                  <RegisterCourierPage />
                </ProtectedRoute>
              } />
              <Route path="/install" element={<InstallPage />} />
              <Route path="/share-target" element={<PwaShareTargetPage />} />
              <Route path="/file-handler" element={<PwaFileHandlerPage />} />
              <Route path="/protocol-handler" element={<PwaProtocolHandlerPage />} />
              <Route path="/services" element={<ServicesPage />} />
              <Route path="/services/provider/register" element={<ServiceProviderRegistrationPage />} />
              <Route path="/services/:listingId" element={<ServiceOfferingDetailsPage />} />
              <Route path="/services/requests" element={<ServiceRequestsPage />} />
              <Route path="/services/provider" element={<ServiceProviderDashboardPage />} />
              <Route path="/services/provider/requests/:requestId" element={<ServiceProviderRequestDetailPage />} />
              <Route path="/services/provider/payout" element={
                <ProtectedRoute allowedRoles={['service_provider']}>
                  <ServiceProviderPayoutPage />
                </ProtectedRoute>
              } />
              <Route path="/services/provider-listings" element={<ServiceProviderListingsPage />} />
              <Route path="/admin/services/offerings" element={<AdminServiceOfferingsPage />} />
              <Route path="/services/providers/:profileId" element={<ServiceProviderDetailPage />} />
              <Route path="/services/provider-history" element={
                <ProtectedRoute allowedRoles={['service_provider']}>
                  <ServiceProviderHistoryPage />
                </ProtectedRoute>
              } />
              <Route path="/help" element={<HelpPage />} />
              <Route path="/contact" element={<HelpPage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/tentang-kami" element={<AboutPage />} />
              <Route path="/pricing" element={<PricingPage />} />
              <Route path="/privacy" element={<PrivacyPolicyPage />} />
              <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
              <Route path="/account-deletion" element={<AccountDeletionPage />} />
              <Route path="/delete-account" element={<AccountDeletionPage />} />
              <Route path="/terms" element={<TermsPage />} />
              <Route path="/transaction-policy" element={<TransactionPolicyPage />} />
              <Route path="/refund-policy" element={<TransactionPolicyPage />} />
              <Route path="/email-confirmation" element={<EmailConfirmationPage />} />
              <Route path="/unauthorized" element={<UnauthorizedPage />} />

              {/* Generic dashboard entrypoint: route users to their role workspace. */}
              <Route path="/dashboard" element={<DashboardRoute />} />

              {/* Protected buyer routes */}
              <Route path="/cart" element={<CartPage />} />
              <Route path="/checkout-info" element={<CheckoutInfoPage />} />
              <Route path="/checkout" element={<CheckoutRoute />} />
              <Route path="/payment/:orderId" element={<PaymentConfirmationPage />} />
              <Route path="/payment/gdc/:orderId/:attemptId" element={<GdcQrisPaymentPage />} />
              <Route path="/guest-orders/:orderId" element={<GuestOrderStatusPage />} />
              <Route path="/guest-order/:orderId" element={<GuestOrderStatusPage />} />
              <Route path="/orders" element={
                <ProtectedRoute>
                  <OrdersPage />
                </ProtectedRoute>
              } />
              <Route path="/orders/:orderId" element={
                <ProtectedRoute>
                  <OrdersPage />
                </ProtectedRoute>
              } />
              <Route path="/orders/:orderId/tracking" element={
                <ProtectedRoute>
                  <OrderTrackingPage />
                </ProtectedRoute>
              } />
              <Route path="/account" element={
                <ProtectedRoute>
                  <AccountPage />
                </ProtectedRoute>
              } />
              <Route path="/profile" element={
                <ProtectedRoute>
                  <AccountPage />
                </ProtectedRoute>
              } />
              <Route path="/settings" element={
                <ProtectedRoute>
                  <SettingsPage />
                </ProtectedRoute>
              } />
              <Route path="/addresses" element={
                <ProtectedRoute>
                  <SavedAddressesPage />
                </ProtectedRoute>
              } />

              {/* Courier routes - no allowedRoles, page handles registration status */}
              <Route path="/courier" element={
                <ProtectedRoute>
                  <CourierDashboardPage />
                </ProtectedRoute>
              } />
              <Route path="/courier/earnings" element={
                <ProtectedRoute>
                  <CourierEarningsPage />
                </ProtectedRoute>
              } />
              <Route path="/courier/history" element={
                <ProtectedRoute>
                  <CourierHistoryPage />
                </ProtectedRoute>
              } />
              <Route path="/courier/withdrawal" element={
                <ProtectedRoute>
                  <CourierWithdrawalPage />
                </ProtectedRoute>
              } />
              <Route path="/courier/performa" element={
                <ProtectedRoute>
                  <CourierPerformaPage />
                </ProtectedRoute>
              } />
              <Route path="/courier/deposit" element={
                <ProtectedRoute>
                  <CourierDepositPage />
                </ProtectedRoute>
              } />
              <Route path="/courier/qris-application" element={
                <ProtectedRoute>
                  <CourierQrisApplicationPage />
                </ProtectedRoute>
              } />
              <Route path="/courier/commission-wallet" element={
                <ProtectedRoute>
                  <CourierCommissionWalletPage />
                </ProtectedRoute>
              } />
              <Route path="/courier/chat" element={
                <ProtectedRoute>
                  <CourierChatPage />
                </ProtectedRoute>
              } />
              <Route path="/courier/rides" element={
                <ProtectedRoute>
                  <CourierRidesPage />
                </ProtectedRoute>
              } />
              <Route path="/courier/deliveries" element={
                <ProtectedRoute>
                  <CourierDeliveryPage />
                </ProtectedRoute>
              } />
              <Route path="/courier/slip" element={
                <ProtectedRoute>
                  <CourierSlipPage />
                </ProtectedRoute>
              } />
              <Route path="/courier/store" element={
                <ProtectedRoute>
                  <DriverStorePage />
                </ProtectedRoute>
              } />
              
              {/* Ride routes */}
              <Route path="/ride" element={<TransportServicesPage />} />
              <Route path="/ride/passenger" element={
                <ProtectedRoute>
                  <RideBookingPage />
                </ProtectedRoute>
              } />
              <Route path="/ride/courier" element={
                <ProtectedRoute>
                  <CourierBookingPage />
                </ProtectedRoute>
              } />
              <Route path="/ride/history" element={
                <ProtectedRoute>
                  <RideHistoryPage />
                </ProtectedRoute>
              } />
              <Route path="/ride/:id" element={
                <ProtectedRoute>
                  <RideTrackingPage />
                </ProtectedRoute>
              } />
              <Route path="/transport/payment/:transportType/:transportId" element={
                <ProtectedRoute>
                  <TransportQrisPaymentPage />
                </ProtectedRoute>
              } />
              <Route path="/orders/:orderId/review" element={
                <ProtectedRoute>
                  <ReviewsPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/:merchantId/review" element={
                <ProtectedRoute>
                  <MerchantReviewPage />
                </ProtectedRoute>
              } />
              <Route path="/wishlist" element={
                <ProtectedRoute>
                  <WishlistPage />
                </ProtectedRoute>
              } />
              <Route path="/reviews/mine" element={
                <ProtectedRoute>
                  <MyReviewsPage />
                </ProtectedRoute>
              } />
              <Route path="/recently-viewed" element={
                <ProtectedRoute>
                  <RecentlyViewedPage />
                </ProtectedRoute>
              } />
              <Route path="/buyer/chat" element={
                <ProtectedRoute>
                  <BuyerChatPage />
                </ProtectedRoute>
              } />
              <Route path="/flash-sale" element={<FlashSalePage />} />
              <Route path="/compare" element={<ProductComparePage />} />
              <Route path="/loyalty" element={<ProtectedRoute><LoyaltyPage /></ProtectedRoute>} />
              <Route path="/vouchers" element={<VoucherPage />} />
              <Route path="/rekomendasi" element={<RekomendasisPage />} />
              <Route path="/cashback" element={<ProtectedRoute><CashbackPage /></ProtectedRoute>} />
              <Route path="/referral" element={<ProtectedRoute><ReferralPage /></ProtectedRoute>} />
              <Route path="/support" element={<ProtectedRoute><BuyerSupportPage /></ProtectedRoute>} />
              <Route path="/langganan" element={<ProtectedRoute><SubscriptionPage /></ProtectedRoute>} />
              <Route path="/orders/:orderId/dispute" element={
                <ProtectedRoute>
                  <DisputePage />
                </ProtectedRoute>
              } />
              <Route path="/orders/:orderId/invoice" element={
                <ProtectedRoute>
                  <InvoicePage />
                </ProtectedRoute>
              } />
              {/* Admin routes */}
              <Route path="/admin" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminDashboardPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/chat" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminChatPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/settings" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminSettingsPage />
                </ProtectedRoute>
              } />
                <Route path="/admin/merchants" element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <AdminMerchantsPage />
                  </ProtectedRoute>
                } />
                <Route path="/admin/service-providers" element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <AdminServiceProvidersPage />
                  </ProtectedRoute>
                } />
                <Route path="/admin/qris-applications" element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <AdminQrisApplicationsPage />
                  </ProtectedRoute>
                } />
                <Route path="/admin/qris-merchant-settings" element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <Navigate to="/admin/qris-applications" replace />
                  </ProtectedRoute>
                } />
                <Route path="/admin/halal" element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <AdminHalalManagementPage />
                  </ProtectedRoute>
                } />
                <Route path="/admin/halal-regulation" element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <AdminHalalRegulationPage />
                  </ProtectedRoute>
                } />
              <Route path="/admin/merchants/:id" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminMerchantDetailPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/village-dashboard" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminVillageTourismDashboardPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/villages" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminVillagesPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/tourism" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <DesaTourismPage adminMode />
                </ProtectedRoute>
              } />
              <Route path="/admin/villages/:id" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminVillageDetailPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/couriers" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminCouriersPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/expeditions" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminExpeditionProvidersPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/shipping-rates" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminShippingRatesPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/shipping-approval" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminShippingApprovalPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/promotions" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminPromotionsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/codes" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminCodesPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/orders" element={
                <ProtectedRoute allowedRoles={['admin', 'super_admin']}>
                  <AdminOrdersPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/users" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminUsersPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/users/geography" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminUserGeographyPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/reports" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminReportsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/visitor-analytics" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminVisitorAnalyticsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/refunds" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminRefundsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/approval-center" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminApprovalCenterPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/disputes" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminDisputeCenterPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/service-disputes" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminServiceDisputesPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/logs" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminLogsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/payment-history" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminPaymentHistoryPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/gdc-transaction-history" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminGdcTransactionHistoryPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/withdrawals" element={<Navigate to="/admin/payout-requests" replace />} />
              <Route path="/admin/payout-requests" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminPayoutRequestsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/wallet-commissions" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminWalletCommissionPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/commission-settings" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminCommissionSettingsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/referral-commissions" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminReferralCommissionsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/verifikator-commissions" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminVerifikatorCommissionsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/verifier-commerce" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminVerifierCommercePage />
                </ProtectedRoute>
              } />
              <Route path="/admin/finance" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminFinancePage />
                </ProtectedRoute>
              } />
              <Route path="/admin/finance/merchants" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminFinancePage />
                </ProtectedRoute>
              } />
              <Route path="/admin/finance/villages" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminVillageFinancePage />
                </ProtectedRoute>
              } />
              <Route path="/admin/finance/couriers" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminCourierFinancePage />
                </ProtectedRoute>
              } />
              <Route path="/admin/finance/services" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminServiceFinancePage />
                </ProtectedRoute>
              } />
              <Route path="/admin/services" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminServicesPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/services/reviews" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminServiceReviewsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/services/operations" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminServiceOperationsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/services/categories" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminServiceCategoriesPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/services/catalog" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminServiceCatalogDashboardPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/services/requirements" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminServiceRequirementsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/banners" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminBannersPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/broadcast" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminBroadcastPage />
                </ProtectedRoute>
              } />

              <Route path="/admin/roles" element={
                <ProtectedRoute allowedRoles={['admin', 'super_admin']}>
                  <AdminRolesPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/role-access" element={
                <ProtectedRoute allowedRoles={['admin', 'super_admin']}>
                  <AdminRoleAccessPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/verifikator-teams" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminVerifikatorTeamsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/backup" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminBackupPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/categories" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminCategoriesPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/scheduled-backup" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminBackupPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/verifikator-withdrawals" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminVerifikatorWithdrawalsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/pos" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminPOSPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/komisi" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminKomisiPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/audit-log" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminAuditLogPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/ojek-dashboard" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminOjekDashboardPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/rides" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminRidesPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/ojek-settings" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminOjekSettingsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/realtime" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminRealtimeDashboardPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/system-health" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminSystemHealthPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/whatsapp" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminWhatsAppPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/api-keys" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminApiKeysPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/pwa-devices" element={
                <ProtectedRoute allowedRoles={["admin"]}>
                  <AdminPwaDevicesPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/login-activity" element={
                <ProtectedRoute allowedRoles={["admin"]}>
                  <AdminLoginActivityPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/fraud-blocks" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminOrderFraudBlocksPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/push-notification" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminPushNotificationPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/push-monitoring" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminPushMonitoringPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/meal-recommendations" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminMealRecommendationsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/push-subscribers" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminPushSubscribersPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/cashback" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminCashbackPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/iklan" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminIklanPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/iklan-wisata" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminTourismAdsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/iklan/laporan" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminIklanLaporanPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/support-tickets" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminSupportTicketsPage />
                </ProtectedRoute>
              } />
              <Route path="/admin/seo" element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminSEOPage />
                </ProtectedRoute>
              } />

              {/* Verifikator routes */}
              <Route path="/verifikator" element={
                <ProtectedRoute allowedRoles={['verifikator', 'admin']}>
                  <VerifikatorDashboardPage />
                </ProtectedRoute>
              } />
              <Route path="/verifikator/team" element={
                <ProtectedRoute allowedRoles={['verifikator', 'admin']}>
                  <VerifikatorTeamPage />
                </ProtectedRoute>
              } />
              <Route path="/verifikator/merchants" element={
                <ProtectedRoute allowedRoles={['verifikator', 'admin']}>
                  <VerifikatorMerchantsPage />
                </ProtectedRoute>
              } />
              <Route path="/verifikator/couriers" element={
                <ProtectedRoute allowedRoles={['verifikator', 'admin']}>
                  <VerifikatorCouriersPage />
                </ProtectedRoute>
              } />
              <Route path="/verifikator/service-providers" element={
                <ProtectedRoute allowedRoles={['verifikator', 'admin']}>
                  <VerifikatorServiceProvidersPage />
                </ProtectedRoute>
              } />
              <Route path="/verifikator/ekonomi" element={
                <ProtectedRoute allowedRoles={['verifikator', 'admin']}>
                  <VerifikatorEkonomiPage />
                </ProtectedRoute>
              } />
              <Route path="/verifikator/event-desa" element={
                <ProtectedRoute allowedRoles={['verifikator', 'admin']}>
                  <VerifikatorEventPage />
                </ProtectedRoute>
              } />
              <Route path="/verifikator/shipping-rates" element={
                <ProtectedRoute allowedRoles={['verifikator', 'admin']}>
                  <VerifikatorShippingRatesPage />
                </ProtectedRoute>
              } />
              <Route path="/verifikator/kas-report" element={
                <ProtectedRoute allowedRoles={['verifikator', 'admin']}>
                  <VerifikatorKasReportPage />
                </ProtectedRoute>
              } />
              <Route path="/verifikator/earnings" element={
                <ProtectedRoute allowedRoles={['verifikator', 'admin']}>
                  <VerifikatorEarningsPage />
                </ProtectedRoute>
              } />

              {/* Merchant routes - no allowedRoles, page handles registration status */}
              <Route path="/merchant" element={
                <ProtectedRoute>
                  <MerchantDashboardPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/products" element={
                <ProtectedRoute>
                  <MerchantProductsPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/products/:productId" element={
                <ProtectedRoute>
                  <MerchantProductDetailPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/orders" element={
                <ProtectedRoute>
                  <MerchantOrdersPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/fulfillment" element={
                <ProtectedRoute>
                  <MerchantFulfillmentPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/price-book" element={
                <ProtectedRoute>
                  <MerchantPriceBookPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/loyalty-rules" element={
                <ProtectedRoute>
                  <MerchantLoyaltyRulesPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/settings" element={
                <ProtectedRoute>
                  <MerchantSettingsPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/analytics" element={
                <ProtectedRoute>
                  <MerchantAnalyticsPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/reviews" element={
                <ProtectedRoute>
                  <MerchantReviewsPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/promo" element={
                <ProtectedRoute>
                  <MerchantPromoPage />
                </ProtectedRoute>
              } />              <Route path="/merchant/withdrawal" element={
                <ProtectedRoute>
                  <MerchantWithdrawalPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/refunds" element={
                <ProtectedRoute>
                  <MerchantRefundsPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/gallery" element={
                <ProtectedRoute>
                  <MerchantGalleryPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/finance" element={
                <ProtectedRoute>
                  <MerchantFinancePage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/financial-statement" element={
                <ProtectedRoute allowedRoles={['merchant']}>
                  <MerchantFinancialStatementPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/stock" element={
                <ProtectedRoute>
                  <MerchantStockPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/subscription" element={
                <ProtectedRoute>
                  <Navigate to="/merchant/pos/subscribe" replace />
                </ProtectedRoute>
              } />
              <Route path="/merchant/wallet" element={
                <ProtectedRoute>
                  <Navigate to="/merchant/financial-statement" replace />
                </ProtectedRoute>
              } />
              <Route path="/merchant/flash-sale" element={
                <ProtectedRoute>
                  <MerchantFlashSalePage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/vouchers" element={
                <ProtectedRoute>
                  <MerchantVouchersPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/scheduled-promo" element={
                <ProtectedRoute>
                  <MerchantScheduledPromoPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/visitor-stats" element={
                <ProtectedRoute>
                  <MerchantVisitorStatsPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/chat" element={
                <ProtectedRoute>
                  <MerchantChatPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/store" element={
                <ProtectedRoute>
                  <MerchantStorePage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/pos/subscribe" element={
                <ProtectedRoute allowedRoles={['admin', 'merchant']}>
                  <MerchantPOSSubscribePage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/pos/settings" element={
                <POSAccessRoute>
                  <Navigate to="/merchant/pos/pengaturan" replace />
                </POSAccessRoute>
              } />
              <Route path="/merchant/dues" element={
                <ProtectedRoute>
                  <MerchantDuesPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/notifikasi-wa" element={
                <ProtectedRoute>
                  <MerchantNotifikasiWAPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/import-export" element={
                <ProtectedRoute>
                  <MerchantImportExportPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/insight" element={
                <ProtectedRoute>
                  <MerchantInsightPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/iklan" element={
                <ProtectedRoute>
                  <MerchantIklanPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/bundle" element={
                <ProtectedRoute>
                  <MerchantBundlePage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/preorder" element={
                <ProtectedRoute>
                  <MerchantPreOrderPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/grosir" element={
                <ProtectedRoute>
                  <MerchantGrosirPage />
                </ProtectedRoute>
              } />
              <Route path="/merchant/pajak" element={
                <ProtectedRoute>
                  <MerchantPajakPage />
                </ProtectedRoute>
              } />

              {/* Admin Desa routes - only tourism, no merchants */}
              <Route path="/desa" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaDashboardPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/chat" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaChatPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/tourism" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaTourismPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/iklan-wisata" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaTourismAdsPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/ekonomi" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaEkonomiPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/event" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaEventPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/keanggotaan" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaKeanggotaanPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/broadcast" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaBroadcastPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/peta" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaPetaPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/laporan-wisata" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaLaporanWisataPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/donasi" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaDonasiPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/bumdes" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaBumdesPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/bumdes/orders" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaBumdesPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/bumdes/products" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaBumdesPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/bumdes/stores" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaBumdesPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/bumdes/transactions" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaBumdesFinancialPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/bumdes/reports" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaBumdesFinancialPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/bumdes/payout" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaBumdesPayoutPage />
                </ProtectedRoute>
              } />
              {/* P1.4: Verifikasi merchant oleh admin desa */}
              <Route path="/desa/merchants" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaMerchantPage />
                </ProtectedRoute>
              } />
              {/* P3: Admin Desa & Ekosistem Wisata */}
              <Route path="/desa/profil" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaProfilPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/paket-wisata" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaPaketWisataPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/pemandu" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaPemanduPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/laporan-keuangan" element={
                <ProtectedRoute allowedRoles={['admin_desa', 'admin']}>
                  <DesaLaporanKeuanganPage />
                </ProtectedRoute>
              } />
              <Route path="/desa/komisi-referral" element={
                <ProtectedRoute allowedRoles={['admin_desa']}>
                  <DesaReferralEarningsPage />
                </ProtectedRoute>
              } />

              {/* Notifications */}
              <Route path="/notifications" element={
                <ProtectedRoute>
                  <NotificationsPage />
                </ProtectedRoute>
              } />

              {/* Custom store link - must be before catch-all */}
              <Route path="/s/:slug" element={<MerchantSlugResolver />} />

              {/* Legacy POS routes: preserve bookmarks while Merchant becomes canonical. */}
              <Route path="/pos/*" element={<POSAccessRoute><LegacyPOSRedirect /></POSAccessRoute>} />
              {/* POS SaaS Routes */}
              <Route path="/merchant/pos/setup" element={<POSAccessRoute><POSSetupPage /></POSAccessRoute>} />
              {/* There is one merchant dashboard. POS is an operational capability inside it. */}
              <Route path="/merchant/pos" element={<POSAccessRoute><Navigate to="/merchant" replace state={{ fromPOSRoute: true }} /></POSAccessRoute>} />
              <Route path="/merchant/pos/kasir" element={<POSAccessRoute><POSKasirPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/transaksi" element={<POSAccessRoute><POSTransaksiPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/retur" element={<POSAccessRoute><POSReturPage /></POSAccessRoute>} />
              {/* Product catalog is owned by Merchant; keep the old POS URL as a compatibility redirect. */}
              <Route path="/merchant/pos/produk" element={<POSAccessRoute><Navigate to="/merchant/products" replace /></POSAccessRoute>} />
              <Route path="/merchant/pos/kategori" element={<POSAccessRoute><POSKategoriPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/customer" element={<POSAccessRoute><POSCustomerPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/supplier" element={<POSAccessRoute><POSSupplierPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/hutang" element={<POSAccessRoute><POSHutangPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/gudang" element={<POSAccessRoute><POSGudangPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/stok" element={<POSAccessRoute><POSStokPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/laporan" element={<POSAccessRoute><POSLaporanPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/pengguna" element={<POSAccessRoute><POSPenggunaPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/pengaturan" element={<POSAccessRoute><POSPengaturanPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/pembelian" element={<POSAccessRoute><POSPembelianPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/kas" element={<POSAccessRoute><POSKasPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/laporan/laba-rugi" element={<POSAccessRoute><POSLaporanLabaRugiPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/laporan/kasir" element={<POSAccessRoute><POSLaporanKasirPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/laporan/stok" element={<POSAccessRoute><POSLaporanStokPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/laporan/cashflow" element={<POSAccessRoute><POSLaporanCashflowPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/analitik" element={<POSAccessRoute><POSAnalitikPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/transfer-stok" element={<POSAccessRoute><POSTransferStokPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/laporan/outlet" element={<POSAccessRoute><POSLaporanOutletPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/audit" element={<POSAccessRoute><POSAuditPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/offline-conflicts" element={<POSAccessRoute><POSOfflineConflictPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/akses" element={<POSAccessRoute><POSAksesPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/promosi" element={<POSAccessRoute><POSPromosiPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/loyalty" element={<POSAccessRoute><POSLoyaltyPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/integrasi" element={<POSAccessRoute><POSIntegrasiPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/analitik-produk" element={<POSAccessRoute><POSAnalitikProdukPage /></POSAccessRoute>} />
              {/* Kiosk is a display mode, not a second transaction engine. */}
              <Route path="/merchant/pos/kiosk" element={<POSAccessRoute><Navigate to="/merchant/pos/kasir?mode=kiosk" replace state={{ fromKioskMode: true }} /></POSAccessRoute>} />
              <Route path="/merchant/pos/akuntansi" element={<POSAccessRoute><POSAkuntansiPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/bahan-baku" element={<POSAccessRoute><POSBahanBakuPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/resep" element={<POSAccessRoute><POSResepPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/meja" element={<POSAccessRoute><POSMejaPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/kds" element={<POSAccessRoute><POSKDSPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/jadwal" element={<POSAccessRoute><POSJadwalPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/absensi" element={<POSAccessRoute><POSAbsensiPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/penggajian" element={<POSAccessRoute><POSPenggajianPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/hutang-piutang" element={<POSAccessRoute><POSHutangPiutangPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/target-omzet" element={<POSAccessRoute><POSTargetOmzetPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/harga" element={<POSAccessRoute><POSHargaPage /></POSAccessRoute>} />
              <Route path="/merchant/pos/menu-qr" element={<POSAccessRoute><POSMenuQRPage /></POSAccessRoute>} />

              {/* Menu Digital QR — publik, tidak perlu login */}
              <Route path="/menu/:tenantId/:tableId" element={<MenuPublicPage />} />
              <Route path="/menu/:tenantId" element={<MenuPublicPage />} />
              <Route path="/order/:tenantId/:orderId" element={<OrderStatusPage />} />

              {/* QR Pay — halaman konfirmasi buyer, akses publik (tidak perlu login untuk buka, login saat konfirmasi) */}
              <Route path="/qrpay/:token" element={<QRPayConfirmPage />} />

              {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
              <Route path="*" element={<NotFound />} />
              </Routes>
              </MerchantQrisApplicationAccessGate>
              </RouteTransition>
                </Suspense>
            <FeatureTour />
            <PublicFooter />
          </BrowserRouter>
              </PWAProvider>
        </CartProvider>
            </POSProvider>
      </WhitelabelProvider>
    </AuthProvider>
  </TooltipProvider>
      </QueryClientProvider>
      </ErrorBoundary>
    </SplashScreen>
  </ThemeProvider>
);

export default App;
