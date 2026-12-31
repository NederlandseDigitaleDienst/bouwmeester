import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

import { ChatInput } from './ChatInput';

const sendMessage = vi.fn();
const addAttachment = vi.fn().mockResolvedValue(undefined);
const chat = { isLoading: false, uploadingCount: 0 };

vi.mock('@/contexts/ChatContext', () => ({
  useChat: () => ({
    sendMessage,
    ...chat,
    pendingAttachments: [],
    addAttachment,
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

/** What the composer reports on Enter and on its send button. */
function send(container: HTMLElement) {
  act(() => {
    container.querySelector('nldd-message-composer')!.dispatchEvent(
      new CustomEvent('send', { detail: { value: editor(container).value }, cancelable: true }),
    );
  });
}

describe('ChatInput', () => {
  beforeEach(() => sendMessage.mockClear());

  it('starts empty and sends nothing while empty', () => {
    const { container } = render(<ChatInput />);
    expect(editor(container).value).toBe('');
    send(container);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('sends what was typed and nothing else, and is empty again afterwards', () => {
    const { container } = render(<ChatInput />);
    type(container, 'Welke taken staan open?\n');
    send(container);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith('Welke taken staan open?', []);
    expect(editor(container).value).toBe('');
  });

  it('sends a mention as its label, with the id beside it', () => {
    const { container } = render(<ChatInput />);
    type(container, 'Wat doet [@Persoon Kaya](user:p1) aan [#Dossier D-318](node:n1)?');
    send(container);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(
      'Wat doet @Persoon Kaya aan #Dossier D-318?',
      [
        { id: 'p1', label: 'Persoon Kaya', type: 'person' },
        { id: 'n1', label: 'Dossier D-318', type: 'node' },
      ],
    );
  });

  it('keeps the text while an answer or an upload is under way', () => {
    for (const busy of [{ isLoading: true }, { uploadingCount: 1 }]) {
      Object.assign(chat, { isLoading: false, uploadingCount: 0 }, busy);
      const { container, unmount } = render(<ChatInput />);
      type(container, 'En nu?');
      send(container);
      expect(sendMessage).not.toHaveBeenCalled();
      expect(editor(container).value).toBe('En nu?');
      unmount();
    }
    Object.assign(chat, { isLoading: false, uploadingCount: 0 });
  });

  it('uploads every file the composer hands over', () => {
    const { container } = render(<ChatInput />);
    const files = [new File(['a'], 'a.pdf'), new File(['b'], 'b.pdf')];
    act(() => {
      container.querySelector('nldd-message-composer')!.dispatchEvent(new CustomEvent('attach', { detail: { files } }));
    });
    expect(addAttachment.mock.calls.map(([f]) => f)).toEqual(files);
  });
});
