import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

import { ChatInput } from './ChatInput';

const sendMessage = vi.fn();

vi.mock('@/contexts/ChatContext', () => ({
  useChat: () => ({
    sendMessage,
    isLoading: false,
    pendingAttachments: [],
    uploadingCount: 0,
    addAttachment: vi.fn(),
    removeAttachment: vi.fn(),
  }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showError: vi.fn() }) }));

type Editor = HTMLElement & { value: string };
const editor = (container: HTMLElement) =>
  container.querySelector<Editor>('nldd-rich-text-editor')!;

function type(container: HTMLElement, value: string) {
  const el = editor(container);
  act(() => {
    el.value = value;
    el.dispatchEvent(new CustomEvent('input', { detail: { value } }));
  });
}

function pressEnter(container: HTMLElement) {
  act(() => {
    editor(container).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, composed: true }),
    );
  });
}

describe('ChatInput', () => {
  beforeEach(() => sendMessage.mockClear());

  it('starts empty and sends nothing while empty', () => {
    const { container } = render(<ChatInput />);
    expect(editor(container).value).toBe('');
    pressEnter(container);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('sends what was typed and nothing else, and is empty again afterwards', () => {
    const { container } = render(<ChatInput />);
    type(container, 'Welke taken staan open?\n');
    pressEnter(container);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith('Welke taken staan open?', []);
    expect(editor(container).value).toBe('');
  });

  it('sends a mention as its label, with the id beside it', () => {
    const { container } = render(<ChatInput />);
    type(container, 'Wat doet [@Persoon Kaya](user:p1) aan [#Dossier D-318](node:n1)?');
    pressEnter(container);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(
      'Wat doet @Persoon Kaya aan #Dossier D-318?',
      [
        { id: 'p1', label: 'Persoon Kaya', type: 'person' },
        { id: 'n1', label: 'Dossier D-318', type: 'node' },
      ],
    );
  });
});
