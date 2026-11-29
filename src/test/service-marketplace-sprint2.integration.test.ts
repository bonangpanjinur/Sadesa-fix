import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

type Actor = { email: string; password: string };
type FixtureConfig = {
  url: string;
  anonKey: string;
  buyerA: Actor;
  buyerB: Actor;
  providerA: Actor;
  providerB: Actor;
  admin: Actor;
  ordinary: Actor;
  buyerBRequestId: string;
  providerBProfileId: string;
  providerBFilePath: string;
  providerBRequirementId: string;
  providerAProfileId: string;
};

const enabled = process.env.RUN_SERVICE_MARKETPLACE_SPRINT2_INTEGRATION === 'true';
const value = (key: string) => {
  const result = process.env[key];
  if (!result) throw new Error(`Missing required staging fixture variable ${key}`);
  return result;
};
const actor = (prefix: string): Actor => ({
  email: value(`SVC_S2_${prefix}_EMAIL`),
  password: value(`SVC_S2_${prefix}_PASSWORD`),
});

function loadConfig(): FixtureConfig | null {
  if (!enabled) return null;
  return {
    url: process.env.SUPABASE_TEST_URL || value('VITE_SUPABASE_URL'),
    anonKey: process.env.SUPABASE_TEST_ANON_KEY || value('VITE_SUPABASE_PUBLISHABLE_KEY'),
    buyerA: actor('BUYER_A'),
    buyerB: actor('BUYER_B'),
    providerA: actor('PROVIDER_A'),
    providerB: actor('PROVIDER_B'),
    admin: actor('ADMIN'),
    ordinary: actor('ORDINARY'),
    buyerBRequestId: value('SVC_S2_BUYER_B_REQUEST_ID'),
    providerBProfileId: value('SVC_S2_PROVIDER_B_PROFILE_ID'),
    providerBFilePath: value('SVC_S2_PROVIDER_B_FILE_PATH'),
    providerBRequirementId: value('SVC_S2_PROVIDER_B_REQUIREMENT_ID'),
    providerAProfileId: value('SVC_S2_PROVIDER_A_PROFILE_ID'),
  };
}

const config = loadConfig();
const suite = config ? describe : describe.skip;
const makeClient = (cfg: FixtureConfig) => createClient(cfg.url, cfg.anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
async function signIn(cfg: FixtureConfig, actorFixture: Actor): Promise<SupabaseClient> {
  const client = makeClient(cfg);
  const { data, error } = await client.auth.signInWithPassword(actorFixture);
  expect(error, 'staging actor fixture should authenticate').toBeNull();
  expect(data.session).not.toBeNull();
  return client;
}

suite('Service marketplace Sprint 2 runtime security (staging fixtures only)', () => {
  let buyerA: SupabaseClient;
  let providerA: SupabaseClient;
  let providerB: SupabaseClient;
  let ordinary: SupabaseClient;
  let admin: SupabaseClient;

  beforeAll(async () => {
    if (!config) return;
    [buyerA, providerA, providerB, ordinary, admin] = await Promise.all([
      signIn(config, config.buyerA), signIn(config, config.providerA),
      signIn(config, config.providerB), signIn(config, config.ordinary), signIn(config, config.admin),
    ]);
  });
  afterAll(async () => {
    await Promise.all([buyerA, providerA, providerB, ordinary, admin].filter(Boolean).map((c) => c.auth.signOut()));
  });

  it('buyer A cannot read or mutate buyer B request', async () => {
    const { data, error } = await buyerA.from('service_requests').select('id').eq('id', config!.buyerBRequestId);
    expect(error === null || error.code === '42501').toBe(true);
    expect(data ?? []).toHaveLength(0);
    const changed = await buyerA.from('service_requests').update({ cancellation_reason: 'RLS integration probe' }).eq('id', config!.buyerBRequestId).select('id');
    expect(changed.error === null || changed.error.code === '42501').toBe(true);
    expect(changed.data ?? []).toHaveLength(0);
  });

  it('provider A cannot read provider B profile documents or signed URLs', async () => {
    const files = await providerA.from('service_provider_requirement_files').select('id').eq('profile_id', config!.providerBProfileId);
    expect(files.error === null || files.error.code === '42501').toBe(true);
    expect(files.data ?? []).toHaveLength(0);
    const signed = await providerA.storage.from('service-provider-documents').createSignedUrl(config!.providerBFilePath, 60);
    expect(signed.data?.signedUrl).toBeFalsy();
    expect(signed.error).not.toBeNull();
  });

  it('provider A cannot write requirement values or files for provider B profile', async () => {
    const valueWrite = await providerA.from('service_provider_requirement_values').insert({
      profile_id: config!.providerBProfileId, requirement_id: config!.providerBRequirementId, text_value: 'cross-tenant probe',
    }).select('id');
    expect(valueWrite.error === null || valueWrite.error.code === '42501').toBe(true);
    expect(valueWrite.data ?? []).toHaveLength(0);
    const fileWrite = await providerA.from('service_provider_requirement_files').insert({
      profile_id: config!.providerBProfileId, requirement_id: config!.providerBRequirementId,
      storage_path: `${config!.providerBProfileId}/probe`, original_name: 'probe.pdf', mime_type: 'application/pdf', size_bytes: 100,
    }).select('id');
    expect(fileWrite.error === null || fileWrite.error.code === '42501').toBe(true);
    expect(fileWrite.data ?? []).toHaveLength(0);
  });

  it('provider A cannot edit review requirements', async () => {
    const result = await providerA.from('service_provider_requirements').update({ label: 'RLS probe' }).eq('id', config!.providerBRequirementId).select('id');
    expect(result.error === null || result.error.code === '42501').toBe(true);
    expect(result.data ?? []).toHaveLength(0);
  });

  it('ordinary authenticated actor can read only what app_settings RLS exposes', async () => {
    const read = await ordinary.from('app_settings').select('*').limit(1);
    expect(read.error === null || read.error.code === '42501').toBe(true);
  });

  it('authenticated and anonymous roles cannot invoke service QRIS settlement', async () => {
    const args = {
      p_request_id: config!.buyerBRequestId,
      p_partner_reference_no: '00000000-0000-0000-0000-000000000001',
      p_reference_no: 'S2-ROLE-PROBE',
      p_external_id: '00000000-0000-0000-0000-000000000002',
      p_currency: 'IDR', p_paid_amount: 1, p_paid_at: new Date().toISOString(),
    };
    const authenticated = await ordinary.rpc('settle_service_qris_mpm_payment', args);
    expect(authenticated.error).not.toBeNull();
    const anonymous = await makeClient(config!).rpc('settle_service_qris_mpm_payment', args);
    expect(anonymous.error).not.toBeNull();
  });

  it('admin actor fixture is usable for protected review workflows', async () => {
    const { data, error } = await admin.from('service_profiles').select('id').eq('id', config!.providerAProfileId).limit(1);
    expect(error).toBeNull();
    expect(data).toBeDefined();
  });
});

if (!config) {
  describe('Service marketplace Sprint 2 integration configuration', () => {
    it('is intentionally skipped unless an isolated staging environment and fixtures are explicitly enabled', () => {
      expect(enabled).toBe(false);
    });
  });
}
