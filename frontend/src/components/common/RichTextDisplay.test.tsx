import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { RichTextDisplay } from './RichTextDisplay';

vi.mock('@/contexts/TaskDetailContext', () => ({ useTaskDetail: () => ({ openTaskDetail: vi.fn() }) }));
vi.mock('@/contexts/NodeDetailContext', () => ({ useNodeDetail: () => ({ openNodeDetail: vi.fn() }) }));
vi.mock('@/contexts/PersonDetailContext', () => ({ usePersonDetail: () => ({ openPersonDetail: vi.fn() }) }));

const show = (content: string, inMessage = false) =>
  render(
    <MemoryRouter>
      <RichTextDisplay content={content} inMessage={inMessage} />
    </MemoryRouter>,
  ).container;

describe('RichTextDisplay', () => {
  it.each([false, true])('shows no backslashes of the editor (in a message: %s)', (inMessage) => {
    expect(show('\\[intern\\] zie bijlage\\_2', inMessage).textContent).toBe('[intern] zie bijlage_2');
    expect(show('\\[intern\\] en **vet**', inMessage).textContent?.trim()).toBe('[intern] en vet');
  });

  it('makes a link of a link, also without other formatting', () => {
    const link = show('Zie [de notitie](https://example.nl/a) even.').querySelector('a');
    expect(link?.textContent).toBe('de notitie');
    expect(link?.getAttribute('href')).toBe('https://example.nl/a');
  });

  it('keeps the line breaks of a pasted mail', () => {
    const mail = show('Beste allen,\n1. agenda\n---\nGroet,\nSanne');
    expect(mail.querySelectorAll('br')).toHaveLength(4);
    expect(mail.textContent).toContain('1. agenda');
  });

  it('leaves an address and a path as they are', () => {
    expect(show('https://example.nl/a_b').querySelector('a')?.getAttribute('href')).toBe('https://example.nl/a_b');
    expect(show('C:\\map\\bestand').textContent).toBe('C:\\map\\bestand');
  });
});
