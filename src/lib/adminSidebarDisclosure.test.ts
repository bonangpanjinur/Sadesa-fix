import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sidebar = readFileSync(resolve(process.cwd(), 'src/components/admin/AdminSidebar.tsx'), 'utf8');

describe('admin sidebar disclosure behavior', () => {
  it('keeps grouped navigation state local and expands every group while searching', () => {
    expect(sidebar).toContain('useState<Record<string, boolean>>({');
    expect(sidebar).toContain('const groupOpen = normalizedSearch.length > 0 || openGroups[group.label] === true;');
    expect(sidebar).toContain('onClick={() => toggleGroup(group.label)}');
    expect(sidebar).not.toContain('sadesa-admin-sidebar-groups');
    expect(sidebar).not.toContain('const activeGroup = groups.find');
  });

  it('exposes disclosure state accessibly', () => {
    expect(sidebar).toContain('aria-expanded={groupOpen}');
    expect(sidebar).toContain('aria-label="Navigasi admin"');
    expect(sidebar).toContain("aria-current={active ? 'page' : undefined}");
  });
});
