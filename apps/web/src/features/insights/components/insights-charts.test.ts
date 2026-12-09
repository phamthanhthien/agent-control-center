import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChartTooltipContent } from '@acc/ui/components/chart';

const payload = [{ dataKey: 'turns', name: 'turns', value: 12, color: '#123456', payload: { label: '2026-12-08', sessions: 3, tokens: null } }];

describe('ChartTooltipContent', () => {
  it('shows the label, the exact value and the footer of the hovered point', () => {
    const html = renderToStaticMarkup(
      h(ChartTooltipContent, { active: true, payload, labelKey: 'label', footer: (row) => h('span', null, `sessions ${String(row.sessions)}`) })
    );
    expect(html).toContain('2026-12-08');
    expect(html).toContain('12');
    expect(html).toContain('sessions 3');
  });

  it('renders nothing when inactive or empty', () => {
    expect(renderToStaticMarkup(h(ChartTooltipContent, { active: false, payload }))).toBe('');
    expect(renderToStaticMarkup(h(ChartTooltipContent, { active: true, payload: [] }))).toBe('');
  });

  it('lets the caller word a missing figure instead of printing 0', () => {
    const html = renderToStaticMarkup(
      h(ChartTooltipContent, {
        active: true,
        payload: [{ ...payload[0]!, value: null }],
        labelKey: 'label',
        formatter: (value) => (value === null ? 'not reported' : null),
      })
    );
    expect(html).toContain('not reported');
  });
});
