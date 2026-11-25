import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const soundManager = readFileSync(resolve(process.cwd(), 'src/lib/orderNotificationSound.ts'), 'utf8');
const serviceWorker = readFileSync(resolve(process.cwd(), 'src/sw.ts'), 'utf8');
const courierLayout = readFileSync(resolve(process.cwd(), 'src/components/courier/CourierLayout.tsx'), 'utf8');
const merchantLayout = readFileSync(resolve(process.cwd(), 'src/components/merchant/MerchantLayout.tsx'), 'utf8');
const alarmActivationDialog = readFileSync(resolve(process.cwd(), 'src/components/notifications/AlarmActivationDialog.tsx'), 'utf8');
const merchantPushMigration = readFileSync(resolve(process.cwd(), 'archive/supabase/migrations/20261005124500_merchant_order_push_notification.sql'), 'utf8');
const merchantPushBundle = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/75_20261005124500_merchant_order_push_notification.sql'), 'utf8');
const paidOrderAlarmMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/182_20261125080000_merchant_alerts_after_payment_success.sql'), 'utf8');
const paymentReceivedMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/149_20261121123000_gdc_qris_mpm_settlement_lifecycle.sql'), 'utf8');
const merchantSettingsPage = readFileSync(resolve(process.cwd(), 'src/pages/merchant/MerchantSettingsPage.tsx'), 'utf8');
const notificationWorker = readFileSync(resolve(process.cwd(), 'supabase/functions/process-notification-queue/index.ts'), 'utf8');
const merchantAlarmHook = readFileSync(resolve(process.cwd(), 'src/hooks/useMerchantOrderAlarm.ts'), 'utf8');
const courierAlarmHook = readFileSync(resolve(process.cwd(), 'src/hooks/useCourierOrderAlarm.ts'), 'utf8');
const audioPermissionModal = readFileSync(resolve(process.cwd(), 'src/components/audio/AudioPermissionModal.tsx'), 'utf8');
const audioPermissionHook = readFileSync(resolve(process.cwd(), 'src/hooks/useAudioPermission.ts'), 'utf8');
const audioManager = readFileSync(resolve(process.cwd(), 'src/lib/audioManager.ts'), 'utf8');
const notificationWorkerSchedule = readFileSync(resolve(process.cwd(), 'archive/supabase/migrations/20261005150000_notification_delivery_worker_cron.sql'), 'utf8');
const supabaseFunctionConfig = readFileSync(resolve(process.cwd(), 'supabase/config.toml'), 'utf8');
const orderAlarmSettingsControl = readFileSync(resolve(process.cwd(), 'src/components/notifications/OrderAlarmSettingsControl.tsx'), 'utf8');
const courierDashboard = readFileSync(resolve(process.cwd(), 'src/pages/CourierDashboardPage.tsx'), 'utf8');
const courierRideDispatch = readFileSync(resolve(process.cwd(), 'archive/supabase/migrations/20260929011000_nearest_courier_sequential_ride_dispatch.sql'), 'utf8');
const courierDeliveryOfferPush = readFileSync(resolve(process.cwd(), 'archive/supabase/migrations/20260929133000_courier_delivery_offer_push.sql'), 'utf8');

describe('courier background alarm contract', () => {
  it('requires first-time audio activation only from signed-in merchants and couriers', () => {
    expect(audioPermissionModal).toContain('isMerchant');
    expect(audioPermissionModal).toContain('isCourier');
    expect(audioPermissionModal).toContain('!authLoading');
    expect(audioPermissionModal).toContain('AKTIFKAN & UJI SUARA');
    expect(audioPermissionHook).toContain('shouldPromptForAudioActivation(isSupported)');
    expect(audioPermissionHook).toContain('setNeedsPermission(true)');
    expect(audioPermissionHook).toContain("enableAudio({ playConfirmationTone: false })");
  });

  it('keeps a user-gesture-unlocked media fallback for hidden tabs', () => {
    expect(soundManager).toContain("new Audio('/notification.wav')");
    expect(soundManager).toContain('document.hidden');
    expect(soundManager).toContain('backgroundAudioUnlocked');
    expect(soundManager).toContain('unlockOrderNotificationAudio');
  });

  it('activates courier alarm and registers background Web Push from the modal', () => {
    expect(courierLayout).toContain('<AlarmActivationDialog audience="courier" />');
    expect(alarmActivationDialog).toContain("audience === 'courier'");
    expect(alarmActivationDialog).toContain('subscribeToPush(user.id)');
    expect(courierAlarmHook).toContain('new Notification');
  });

  it('explains that couriers should keep the app running before going online and requests push permission from the confirmation action', () => {
    expect(courierDashboard).toContain('setOnlineConfirmationOpen(true)');
    expect(courierDashboard).toContain('Jangan tutup aplikasi SaDesa selama status Anda online');
    expect(courierDashboard).toContain('Jangan keluar atau force close aplikasi');
    expect(courierDashboard).toContain('Web Push VAPID');
    expect(courierDashboard).toContain('const permissionRequest = requestPushPermission()');
    expect(courierDashboard).toContain('Saya paham, aktifkan online');
  });

  it('queues push for targeted Ojek rides and delivery offers', () => {
    expect(courierRideDispatch).toContain("'new_ride_request'");
    expect(courierRideDispatch).toContain("'offer_id', v_offer_id::text");
    expect(courierDeliveryOfferPush).toContain("'new_delivery_offer'");
    expect(courierDeliveryOfferPush).toContain('AFTER INSERT ON public.delivery_assignments');
  });

  it('activates merchant alarm and registers background Web Push from the modal', () => {
    expect(merchantLayout).toContain('<AlarmActivationDialog audience="merchant" />');
    expect(alarmActivationDialog).toContain('merchant: {');
    expect(alarmActivationDialog).toContain('Aktifkan Sekarang');
    expect(alarmActivationDialog).toContain('Daftarkan push background');
  });

  it('automatically plays the merchant alarm only when an order payment is confirmed PAID', () => {
    expect(merchantAlarmHook).toContain("event: 'UPDATE', schema: 'public', table: 'orders'");
    expect(merchantAlarmHook).toContain("void playOrderNotificationSound('merchant')");
    expect(merchantAlarmHook).toContain(".eq('payment_status', 'PAID')");
    expect(merchantAlarmHook).toContain('isMerchantOrderPaymentSuccessful(order)');
    expect(merchantAlarmHook).not.toContain("event: 'INSERT', schema: 'public', table: 'orders'");
    expect(merchantAlarmHook).not.toContain('PENDING_STATUSES');
    expect(merchantAlarmHook).toContain("toast.success('Pembayaran berhasil — pesanan siap diproses'");
  });

  it('reconciles unseen paid orders after realtime reconnects or the page resumes', () => {
    expect(merchantAlarmHook).toContain('seedPaidOrders(true)');
    expect(merchantAlarmHook).toContain('reconcilePaidOrders(true)');
    expect(merchantAlarmHook).toContain("window.addEventListener('online', reconcileWhenResumed)");
    expect(merchantAlarmHook).toContain("document.addEventListener('visibilitychange', handleVisibilityChange)");
  });

  it('polls only the signed-in merchant paid-order inbox if Realtime misses a payment update', () => {
    expect(merchantAlarmHook).toContain("setInterval(() =>");
    expect(merchantAlarmHook).toContain('reconcilePaidOrders(true)');
    expect(merchantAlarmHook).toContain(".eq('merchant_id', merchantId)");
    expect(merchantAlarmHook).toContain('window.clearInterval(refreshTimer)');
  });

  it('unlocks audio from the mandatory user-click modal and plays a test tone', () => {
    expect(audioPermissionHook).toContain('await enableAudio();');
    expect(merchantLayout).not.toContain('unlockOnFirstInteraction');
    expect(audioManager).toContain('if (options.playConfirmationTone !== false) await playTestSound();');
  });

  it('retries suspended audio on focus/visibility recovery and flushes queued alerts', () => {
    expect(audioManager).toContain("window.addEventListener('focus', recoverWhenVisible)");
    expect(audioManager).toContain("window.addEventListener('pageshow', recoverWhenVisible)");
    expect(audioManager).toContain("document.addEventListener('visibilitychange', recoverWhenVisible)");
    expect(soundManager).toContain("subscribeAudioManager('statechange', flushPendingSoundAudiences)");
  });

  it('exposes the merchant alarm test control from store settings', () => {
    expect(merchantSettingsPage).toContain('OrderAlarmSettingsControl');
    expect(merchantSettingsPage).toContain('Pilih jenis suara dan volume, lalu uji');
    expect(orderAlarmSettingsControl).toContain('Ikuti Global');
    expect(orderAlarmSettingsControl).toContain('Perubahan di sini hanya berlaku pada perangkat');
    expect(orderAlarmSettingsControl).toContain('Saat aplikasi ditutup, suara mengikuti notifikasi sistem perangkat.');
  });

  it('retires unpaid order-created alerts while retaining the verified payment-success push', () => {
    expect(merchantPushMigration).toContain("'new_merchant_order'");
    expect(paidOrderAlarmMigration).toContain('CREATE OR REPLACE FUNCTION public.notify_order_change()');
    expect(paidOrderAlarmMigration).toContain('CREATE TRIGGER order_notification_trigger');
    expect(paidOrderAlarmMigration).not.toContain("'new_merchant_order'");
    expect(paidOrderAlarmMigration).not.toContain('notification_delivery_jobs');
    expect(paidOrderAlarmMigration).toContain("IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN");
    expect(paymentReceivedMigration).toContain("IF NOT (NEW.payment_status = 'PAID' AND OLD.payment_status IS DISTINCT FROM 'PAID') THEN");
    expect(paymentReceivedMigration).toContain("'payment_received_merchant'");
    expect(merchantPushBundle).toContain('EXECUTE FUNCTION public.notify_order_change();\n$bootstrap_sql_merchant_order_push$;');
    expect(merchantPushBundle).not.toContain('$$$bootstrap_sql_merchant_order_push$;');
  });

  it('retries instead of acknowledging push jobs when VAPID configuration is missing', () => {
    expect(notificationWorker).toContain('if (!vapidPrivateKey || !vapidPublicKey)');
    expect(notificationWorker).toContain('throw new Error("VAPID keys are not configured")');
  });

  it('does not mark a push job successful when the recipient has no usable subscription', () => {
    expect(notificationWorker).toContain('No active push subscriptions for recipient');
    expect(notificationWorker).toContain('if (delivered === 0)');
  });

  it('schedules the queue worker using Vault-backed credentials and handler-level auth', () => {
    expect(notificationWorkerSchedule).toContain('cron.schedule');
    expect(notificationWorkerSchedule).toContain('net.http_post');
    expect(notificationWorkerSchedule).toContain('vault.decrypted_secrets');
    expect(notificationWorkerSchedule).toContain('sadesa_notification_worker_secret');
    expect(notificationWorkerSchedule).toContain('pg_net WITH SCHEMA extensions');
    expect(supabaseFunctionConfig).toContain('[functions.process-notification-queue]');
    expect(supabaseFunctionConfig).toContain('verify_jwt = false');
  });

  it('keeps Web Push as the fallback when the PWA is backgrounded or closed', () => {
    expect(serviceWorker).toContain("self.addEventListener('push'");
    expect(serviceWorker).toContain('showNotification');
    expect(serviceWorker).toContain('silent: false');
    expect(serviceWorker).toContain('vibrate: [...COURIER_ALARM_VIBRATION_PATTERN]');
    expect(serviceWorker).toContain('new_merchant_order');
    expect(serviceWorker).toContain('`merchant-order-${merchantOrderId}`');
    expect(serviceWorker).toContain('`delivery-offer-${deliveryAssignmentId}`');
    expect(serviceWorker).toContain('`ride-offer-${rideId}`');
    expect(serviceWorker).toContain('encodeURIComponent(merchantOrderId)');
  });
});
