import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ToastProvider } from '@/contexts/ToastContext';
import { renderWithProviders } from '@/test/utils';
import type { CorpusNode } from '@/types';
import { NodeOverzicht } from './NodeOverzicht';

vi.mock('@/components/common/AfterPaint', () => ({ AfterPaint: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => false }) }));
vi.mock('@/hooks/useTasks', async (original) => ({
  ...(await original<object>()),
  useTasks: () => ({
    data: [
      { id: 't1', title: 'Klaar', status: 'done' },
      { id: 't2', title: 'Vervallen', status: 'cancelled' },
    ],
  }),
}));

it('does not call a cancelled task finished', () => {
  const node = { id: 'n1', title: 'Onderwerp', node_type: 'politieke_input', created_at: '2027-01-01T00:00:00Z' } as CorpusNode;
  renderWithProviders(<ToastProvider><NodeOverzicht node={node} onShowTab={() => {}} /></ToastProvider>);
  expect(screen.getByText('1 afgerond')).toBeTruthy();
});
