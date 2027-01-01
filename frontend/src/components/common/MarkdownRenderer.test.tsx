import { fireEvent, render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import mermaid from 'mermaid';

import { MarkdownRenderer } from './MarkdownRenderer';

vi.mock('@/contexts/TaskDetailContext', () => ({ useTaskDetail: () => ({ openTaskDetail: vi.fn() }) }));
vi.mock('@/contexts/NodeDetailContext', () => ({ useNodeDetail: () => ({ openNodeDetail: vi.fn() }) }));
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn() } }));

const Place = () => <output>{useLocation().pathname}</output>;

const answer = (content: string) =>
  render(
    <MemoryRouter>
      <MarkdownRenderer content={content} compact onBmLink={vi.fn()} />
      <Place />
    </MemoryRouter>,
  ).container;

describe('links in an answer of the assistant', () => {
  it('goes to another screen', () => {
    const container = answer('Zie [het initiatief](bm://pagina/initiatieven/1).');
    fireEvent.click(container.querySelector('[data-page]')!);
    expect(container.querySelector('output')!.textContent).toBe('/initiatieven/1');
  });

  it('downloads a file, and calls nothing else', () => {
    const link = (path: string) => answer(`[bestand](bm://bestand${path})`).querySelector('a')?.getAttribute('href');
    expect(link('/api/leads/1/attachments/2/download')).toBe('/api/leads/1/attachments/2/download');
    expect(link('/api/export/nodes?node_type=doel')).toBe('/api/export/nodes?node_type=doel');
    expect(link('/api/auth/logout')).toBeUndefined();
    expect(link('/api/x/download/../../auth/logout')).toBeUndefined();
    expect(link('//evil.example/download')).toBeUndefined();
  });

  it('draws a chart, but not one that fetches something', async () => {
    const drawn = async (chart: string) => {
      vi.mocked(mermaid.render).mockClear().mockResolvedValue({ svg: '<svg></svg>', diagramType: 'flowchart' });
      answer(`\`\`\`mermaid\n${chart}\n\`\`\``);
      // Mermaid itself comes in when there is a chart to draw.
      await vi.dynamicImportSettled();
      return vi.mocked(mermaid.render).mock.calls.length > 0;
    };
    expect(await drawn('graph TD\n  A[Doel<br/>2027] --> B[Maatregel]')).toBe(true);
    expect(await drawn('graph TD\n  A@{ img: "//evil.example/?q=geheim" }')).toBe(false);
    expect(await drawn('graph TD\n  A --> B\n  style A fill:url(//evil.example/x)')).toBe(false);
    expect(await drawn('graph TD\n  A["<img src=//evil.example/x>"]')).toBe(false);
  });

  it('does not fetch an image by itself', () => {
    const container = answer('![kaart](https://evil.example/?q=geheim)');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a')!.textContent).toBe('kaart');
  });
});
