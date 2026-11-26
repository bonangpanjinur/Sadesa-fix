export type FinancialTestRole = 'admin' | 'authenticated' | 'merchant';

export interface SyntheticJwtFixture {
  readonly subject: string;
  readonly role: 'authenticated';
  readonly appMetadata: Readonly<Record<string, unknown>>;
  readonly userMetadata: Readonly<Record<string, unknown>>;
}

const jwt = (
  subject: string,
  appMetadata: Readonly<Record<string, unknown>> = {},
  userMetadata: Readonly<Record<string, unknown>> = {},
): SyntheticJwtFixture => ({
  subject,
  role: 'authenticated',
  appMetadata,
  userMetadata,
});

export const financialJwtFixture = {
  actors: {
    adminA: jwt('f1000000-0000-4000-8000-000000000001', { role: 'admin' }),
    adminB: jwt('f1000000-0000-4000-8000-000000000002', { role: 'admin' }),
    authenticatedNonAdmin: jwt('f1000000-0000-4000-8000-000000000003'),
    merchantA: jwt('f1000000-0000-4000-8000-000000000004', {}, { merchant_id: 'f2000000-0000-4000-8000-000000000001' }),
    merchantB: jwt('f1000000-0000-4000-8000-000000000005', {}, { merchant_id: 'f2000000-0000-4000-8000-000000000002' }),
  },
  records: {
    qrisPayment: {
      id: 'f3000000-0000-4000-8000-000000000001',
      ownerType: 'MERCHANT',
      ownerId: 'f2000000-0000-4000-8000-000000000001',
      channel: 'QRIS',
      amount: 125000,
      currency: 'IDR',
      status: 'SETTLED',
      providerReference: 'SYNTH-Q-REF-001',
    },
    withdrawal: {
      id: 'f4000000-0000-4000-8000-000000000001',
      ownerType: 'MERCHANT',
      ownerId: 'f2000000-0000-4000-8000-000000000001',
      amount: 50000,
      currency: 'IDR',
      status: 'PENDING',
      providerReference: 'SYNTH-W-REF-001',
    },
  },
} as const;

export const financialAnonJwtFixture = {
  role: 'anon',
  subject: null,
  appMetadata: {},
  userMetadata: {},
} as const;

export const financialServiceRoleFixture = {
  role: 'service_role',
  subject: null,
  appMetadata: {},
  userMetadata: {},
} as const;
