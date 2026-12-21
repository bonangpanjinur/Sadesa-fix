import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const helper = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcSnap.ts'), 'utf8');

describe('canonical GDC SNAP helper B2B-only contract', () => {
  it('does not expose or emit customer authorization headers', () => {
    expect(helper).not.toContain('customerAccessToken');
    expect(helper).not.toContain('Authorization-Customer');
    expect(helper).toContain('Authorization: `Bearer ${token}`');
  });

  it('keeps B2B access-token and transaction signing primitives', () => {
    expect(helper).toContain('/v1.0/access-token/b2b');
    expect(helper).toContain('grantType: "client_credentials"');
    expect(helper).toContain('RSASSA-PKCS1-v1_5');
    expect(helper).toContain('HMAC');
    expect(helper).toContain('JSON.stringify(body)');
    expect(helper).toContain('AbortController');
  });
});
