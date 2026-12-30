import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clickNldd, getByNlddText } from '@/test/utils';
import { MattermostLidmaatschapSection } from './MattermostLidmaatschapSection';

const createLidmaatschap = vi.fn(async (body: unknown) => body);
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ authenticated: true }) }));
vi.mock('@/api/smoelenboek', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getLidmaatschappen: async () => [
    { id: 'l1', scope_type: 'eenheid', scope_id: 'e1', team_id: 't1', team_naam: 'Team Een', channel_ids: ['c1'], kanaal_namen: ['Algemeen'], met_subeenheden: true },
  ],
  getLidmaatschapOpties: async () => ({
    ingeschakeld: true,
    teams: [{ team_id: 't1', naam: 'Team Een', bot_mag_toevoegen: true }],
    kanalen: ['c1', 'c2'].map((id) => ({ channel_id: id, naam: `Kanaal ${id}`, team_id: 't1', is_private: false })),
  }),
  createLidmaatschap: (body: unknown) => createLidmaatschap(body),
}));

it('starts from the channels that are linked already, so saving drops none', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MattermostLidmaatschapSection scope="eenheid" scopeId="e1" kanBeheren />
    </QueryClientProvider>,
  );
  await screen.findByText('Algemeen');
  clickNldd(getByNlddText('Team koppelen'));
  const select = await waitFor(() => {
    const s = document.querySelector('select');
    if (!s) throw new Error('nog geen select');
    return s;
  });
  fireEvent.change(select, { target: { value: 't1' } });
  await waitFor(() => expect(document.querySelectorAll('nldd-checkbox-field')).toHaveLength(2));
  const [c1, c2] = document.querySelectorAll('nldd-checkbox-field');
  expect(c1.hasAttribute('checked')).toBe(true);
  expect(c2.hasAttribute('checked')).toBe(false);
  clickNldd(getByNlddText('Opslaan'));
  await waitFor(() => expect(createLidmaatschap).toHaveBeenCalled());
  expect(createLidmaatschap.mock.calls[0][0]).toMatchObject({ team_id: 't1', channel_ids: ['c1'] });
});
