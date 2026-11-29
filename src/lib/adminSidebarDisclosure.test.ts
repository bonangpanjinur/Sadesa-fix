import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sidebar = readFileSync(resolve(process.cwd(), 'src/components/admin/AdminSidebar.tsx'), 'utf8');

describe('admin sidebar disclosure behavior', () => {
  it('keeps groups collapsed until search or an explicit group-button click triggers expansion', () => {
    expect(sidebar).toContain('useState<Record<string, boolean>>({})');
    expect(sidebar).toContain('const groupOpen = openGroups[group.label] ?? normalizedSearch.length > 0;');
    expect(sidebar).toContain('onClick={() => toggleGroup(group.label, groupOpen)}');
    expect(sidebar).not.toContain('sadesa-admin-sidebar-groups');
    expect(sidebar).not.toContain('const activeGroup = groups.find');
  });

  it('exposes disclosure state accessibly and animates open/close with reduced-motion support', () => {
    expect(sidebar).toContain('aria-expanded={groupOpen}');
    expect(sidebar).toContain('aria-controls={groupContentId}');
    expect(sidebar).toContain('aria-hidden={!groupOpen}');
    expect(sidebar).toContain('tabIndex={groupOpen ? undefined : -1}');
    expect(sidebar).toContain('grid-rows-[0fr] opacity-0');
    expect(sidebar).toContain('grid-rows-[1fr] opacity-100');
    expect(sidebar).toContain('duration-300');
    expect(sidebar).toContain('motion-reduce:transition-none');
  });
});
