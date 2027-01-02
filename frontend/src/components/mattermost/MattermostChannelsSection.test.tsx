import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelScope, MattermostChannelLink } from '@/api/mattermostChannels';
import { MattermostChannelsSection } from './MattermostChannelsSection';

const api = vi.hoisted(() => ({ listChannels: vi.fn(), updateChannelLink: vi.fn() }));
vi.mock('@/api/mattermostChannels', async (original) => ({ ...(await original<object>()), ...api }));
// Dicht tot iemand het opent; hier gaat het om wat erin staat.
vi.mock('@/components/common/InstellingenBlok', () => ({
  InstellingenBlok: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
const showError = vi.fn();
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showError }) }));

const link = {
  id: 'koppeling',
  channel_display_name: 'Projectkanaal',
  auto_note_enabled: true,
  suggest_leads_enabled: true,
  standup_enabled: false,
  parlementaire_alerts_enabled: false,
  nieuws_alerts_enabled: false,
  bekendmakingen_alerts_enabled: false,
  casus_updates_enabled: false,
  disabled_at: null,
} as MattermostChannelLink;

function toon(type: ChannelScope['type'], kanBeheren = true) {
  api.listChannels.mockResolvedValue([link]);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MattermostChannelsSection scope={{ type, id: 'x' }} kanBeheren={kanBeheren} />
    </QueryClientProvider>,
  );
}
const velden = (root: HTMLElement) => [...root.querySelectorAll('nldd-list nldd-checkbox-field')];

describe('MattermostChannelsSection', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['initiatief', ['Leads voorstellen', 'Volg als stand-up', 'Kamerstukken', 'Nieuws', 'Bekendmakingen']],
    ['lead', ['Berichten als notities', 'Kamerstukken', 'Nieuws', 'Bekendmakingen']],
    ['casus', ['Voortgang in dit kanaal']],
  ] as const)('toont bij een %s alleen wat daar iets doet', async (type, labels) => {
    const { container } = toon(type);
    await screen.findByText('Projectkanaal');
    expect(velden(container).map((v) => v.getAttribute('label'))).toEqual(labels);
  });

  it('zet een schakelaar meteen om en terug als de server weigert', async () => {
    let weiger = (_: Error) => {};
    api.updateChannelLink.mockReturnValue(new Promise((_, reject) => (weiger = reject)));
    const { container } = toon('lead');
    await screen.findByText('Projectkanaal');
    const veld = () => velden(container)[0];
    veld().dispatchEvent(new CustomEvent('change', { detail: { checked: false } }));
    await waitFor(() => expect(veld().hasAttribute('checked')).toBe(false));
    expect(api.updateChannelLink).toHaveBeenCalledWith('koppeling', { auto_note_enabled: false });

    weiger(new Error('Geen toegang'));
    await waitFor(() => expect(veld().hasAttribute('checked')).toBe(true));
    expect(showError).toHaveBeenCalled();
  });

  it('laat een kijker niets omzetten', async () => {
    const { container } = toon('initiatief', false);
    await screen.findByText('Projectkanaal');
    expect(velden(container).every((v) => v.hasAttribute('disabled'))).toBe(true);
  });
});
