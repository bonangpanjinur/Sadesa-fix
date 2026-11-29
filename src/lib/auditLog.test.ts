import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  insert: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: mocks.getUser },
    from: mocks.from,
  },
}));

import { logAdminAction } from './auditLog';

describe('logAdminAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'admin-user-id' } } });
    mocks.from.mockReturnValue({ insert: mocks.insert });
    mocks.insert.mockResolvedValue({ error: null });
  });

  it('reports Supabase insert errors without throwing to the caller', async () => {
    const insertError = { message: 'audit table unavailable' };
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.insert.mockResolvedValue({ error: insertError });

    await expect(logAdminAction('DOCUMENT_PREVIEW', 'provider_requirement_file', 'requirement-id')).resolves.toBeUndefined();

    expect(mocks.from).toHaveBeenCalledWith('admin_audit_logs');
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({
      admin_id: 'admin-user-id',
      action: 'DOCUMENT_PREVIEW',
      entity_id: 'requirement-id',
    }));
    expect(consoleError).toHaveBeenCalledWith('Failed to log admin action:', insertError);
    consoleError.mockRestore();
  });
});
