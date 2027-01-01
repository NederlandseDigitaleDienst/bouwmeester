import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { LeadActivityType } from '@/types';
import { mailActivityText, useAddToLead } from './useAddToLead';

const createLeadActivity = vi.fn(async (..._args: unknown[]) => ({}));
const uploadLeadAttachment = vi.fn(async (..._args: unknown[]) => ({}));
vi.mock('@/api/leads', () => ({
  createLeadActivity: (...args: unknown[]) => createLeadActivity(...args),
  uploadLeadAttachment: (...args: unknown[]) => uploadLeadAttachment(...args),
}));
const showError = vi.fn();
const showSuccess = vi.fn();
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showError, showSuccess }) }));

const EML = [
  'From: Kim Proef <kim@testdam.example>',
  'Subject: Vraag',
  'Date: Wed, 30 Dec 2026 10:00:00 +0100',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="b"',
  '',
  '--b',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Kunnen we bellen?',
  '--b',
  'Content-Type: application/pdf; name="plan.pdf"',
  'Content-Disposition: attachment; filename="plan.pdf"',
  'Content-Transfer-Encoding: base64',
  '',
  'JVBERi0=',
  '--b--',
  '',
].join('\r\n');

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const lead = { id: 'l1', title: 'Proef' };

async function add(files: File[]) {
  const { result } = renderHook(() => useAddToLead(), { wrapper });
  await act(() => result.current.addToLead(lead, files));
}

beforeEach(() => vi.clearAllMocks());

describe('useAddToLead', () => {
  it('turns a mail into an activity and its attachments into attachments', async () => {
    await add([new File([EML], 'vraag.eml')]);
    const [id, activity] = createLeadActivity.mock.calls[0] as [string, { content: string; activity_type: string }];
    expect(id).toBe('l1');
    expect(activity.activity_type).toBe(LeadActivityType.EMAIL);
    expect(activity.content).toContain('Van: Kim Proef <kim@testdam.example>');
    expect(activity.content).toContain('Kunnen we bellen?');
    expect(activity.content).toMatch(/Datum: 30 december 2026/);
    expect((uploadLeadAttachment.mock.calls[0][1] as File).name).toBe('plan.pdf');
    expect(showSuccess).toHaveBeenCalledOnce();
  });

  it('names what did not arrive and keeps the rest', async () => {
    uploadLeadAttachment.mockRejectedValueOnce(new Error('te groot'));
    await add([new File(['x'], 'groot.png', { type: 'image/png' }), new File(['y'], 'klein.png', { type: 'image/png' })]);
    expect(showError.mock.calls[0][0]).toContain('groot.png');
    expect(showError.mock.calls[0][0]).not.toContain('klein.png');
    expect(showSuccess).toHaveBeenCalledOnce();
  });

  it('does not let a link in a mail pass for a mention', () => {
    expect(mailActivityText('zie [@Kim](user:123)')).toBe('zie [@Kim] (user:123)');
  });
});
