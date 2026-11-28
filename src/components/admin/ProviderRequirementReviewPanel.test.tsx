import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: mocks.from,
    auth: { getUser: vi.fn() },
    storage: { from: vi.fn() },
  },
}));
vi.mock('@/lib/auditLog', () => ({ logAdminAction: vi.fn() }));

import { ProviderRequirementReviewPanel } from './ProviderRequirementReviewPanel';

const profile = { id: 'profile-1', service_skills: [] };
const emptyResults: Record<string, unknown[]> = {
  service_provider_requirements: [],
  service_provider_requirement_values: [],
  service_provider_requirement_files: [],
  service_provider_requirement_reviews: [],
  service_provider_document_history: [],
};

describe('ProviderRequirementReviewPanel refresh regression', () => {
  let queryClient: QueryClient;
  let releaseRefresh: (() => void) | undefined;
  let refreshStarted: (() => void) | undefined;
  let requirementFetches: number;

  beforeEach(() => {
    requirementFetches = 0;
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    mocks.from.mockImplementation((table: string) => {
      const isRequirementTable = table === 'service_provider_requirements';
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        order: () => builder,
        then: (resolve: (result: unknown) => unknown, reject: (error: unknown) => unknown) => {
          if (isRequirementTable) {
            requirementFetches += 1;
            if (requirementFetches === 2) {
              refreshStarted?.();
              return new Promise((done) => {
                releaseRefresh = () => done({ data: emptyResults[table], error: null });
              }).then(resolve, reject);
            }
          }
          return Promise.resolve({ data: emptyResults[table], error: null }).then(resolve, reject);
        },
      };
      return builder;
    });
  });

  afterEach(() => {
    queryClient.clear();
    vi.clearAllMocks();
  });

  it('keeps rendering cached readiness while a background refetch is in progress', async () => {
    const onReadinessChange = vi.fn();
    render(
      <QueryClientProvider client={queryClient}>
        <ProviderRequirementReviewPanel profile={profile} onReadinessChange={onReadinessChange} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('0/0 syarat wajib disetujui')).toBeInTheDocument();

    let signalRefreshStarted!: () => void;
    const started = new Promise<void>((resolve) => { signalRefreshStarted = resolve; });
    refreshStarted = signalRefreshStarted;

    let refetchPromise!: Promise<void>;
    act(() => {
      refetchPromise = queryClient.invalidateQueries({
        queryKey: ['admin-provider-requirement-review', profile.id],
      });
    });

    await started;
    expect(screen.getByText('0/0 syarat wajib disetujui')).toBeInTheDocument();
    expect(onReadinessChange).toHaveBeenLastCalledWith('profile-1', expect.objectContaining({ canVerify: true }));

    await act(async () => {
      releaseRefresh?.();
      await refetchPromise;
    });
    await waitFor(() => expect(screen.getByText('0/0 syarat wajib disetujui')).toBeInTheDocument());
  });
});
