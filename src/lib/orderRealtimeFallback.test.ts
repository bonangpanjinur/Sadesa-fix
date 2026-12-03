import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const buyerOrders = readFileSync(resolve(process.cwd(), 'src/pages/OrdersPage.tsx'), 'utf8');
const merchantOrders = readFileSync(resolve(process.cwd(), 'src/pages/merchant/MerchantOrdersPage.tsx'), 'utf8');
const realtimeHook = readFileSync(resolve(process.cwd(), 'src/hooks/useRealtimeOrders.ts'), 'utf8');

describe('order realtime fallback contract', () => {
  it('tracks subscription failures and refreshes merchant orders without realtime', () => {
    expect(realtimeHook).toContain("status === 'CHANNEL_ERROR'");
    expect(realtimeHook).toContain("status === 'TIMED_OUT'");
    expect(realtimeHook).toContain("status === 'CLOSED'");
    expect(realtimeHook).toContain('void fetchOrders(false)');
    expect(realtimeHook).toContain('15_000');
  });

  it('refreshes buyer orders while reconnecting and exposes a connection status', () => {
    expect(buyerOrders).toContain('void refetch()');
    expect(buyerOrders).toContain('buyerRealtimeStatus');
    expect(buyerOrders).toContain('Realtime terputus');
  });

  it('keeps the merchant connection indicator tied to the hook status', () => {
    expect(merchantOrders).toContain('realtimeStatus === \'live\'');
    expect(merchantOrders).toContain('Menyambung ulang');
    expect(merchantOrders).toContain('Offline');
  });
});
