import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderWithProviders, clickNldd, getByNlddLabel, getByNlddText } from '@/test/utils';
import { SyncStatusManager } from './SyncStatusManager';

/** The row is a button; clicking the host is what its handler hears. */
function clickRow(label: string) {
  clickNldd(getByNlddLabel(label));
}

vi.mock('@/api/syncStatus', async () => {
  const actual = await vi.importActual<typeof import('@/api/syncStatus')>(
    '@/api/syncStatus',
  );
  return {
    ...actual,
    getSyncStatus: vi.fn(async () => ({
      laatste_run_per_bron: {
        tooi: '2026-05-09T08:00:00Z',
        kabinet: '2026-05-08T04:00:00Z',
      },
      actief_per_bron: { tooi: 1437, handmatig: 12 },
      open_reconciliations: 2,
    })),
    getSyncLog: vi.fn(async () => [
      {
        id: 'log-1',
        sync_run_id: 'run-1',
        bron: 'tooi',
        action: 'add',
        tooi_uri: 'https://identifier.overheid.nl/tooi/id/oorg/oorg00001',
        organisatie_eenheid_id: 'org-1',
        person_id: null,
        before: null,
        after: { naam: 'Gemeente Verzonnen' },
        note: null,
        created_at: '2026-05-09T08:00:01Z',
      },
      {
        id: 'log-2',
        sync_run_id: 'run-1',
        bron: 'tooi',
        action: 'soft_delete',
        tooi_uri: null,
        organisatie_eenheid_id: 'org-2',
        person_id: null,
        before: { naam: 'Oude organisatie' },
        after: null,
        note: 'afwezig in feed sinds 2026-05-08',
        created_at: '2026-05-09T08:00:02Z',
      },
    ]),
    triggerSync: vi.fn(),
    triggerAllSyncs: vi.fn(),
  };
});

describe('SyncStatusManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders sync-bron rijen met laatste run-tijd', async () => {
    renderWithProviders(<SyncStatusManager />);

    await waitFor(() => {
      expect(getByNlddText('TOOI-waardelijsten')).toBeInTheDocument();
    });
    expect(getByNlddText('Kabinet (rijksoverheid.nl)')).toBeInTheDocument();
  });

  it('toont actief-per-bron tellers en open conflicten', async () => {
    renderWithProviders(<SyncStatusManager />);

    await waitFor(() => {
      expect(screen.getByText('1437')).toBeInTheDocument();
    });
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('Open conflicten')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('opent het log bij klikken op een rij', async () => {
    const { getSyncLog } = await import('@/api/syncStatus');

    renderWithProviders(<SyncStatusManager />);

    await waitFor(() => {
      expect(getByNlddText('TOOI-waardelijsten')).toBeInTheDocument();
    });
    clickRow('TOOI-waardelijsten');

    await waitFor(() => {
      expect(getSyncLog).toHaveBeenCalledWith('tooi', 30);
    });

    await waitFor(() => {
      expect(getByNlddText('Gemeente Verzonnen')).toBeInTheDocument();
    });
    expect(document.body.innerHTML).toContain('afwezig in feed sinds 2026-05-08');
  });

  it('rendert action-badges met action-naam', async () => {
    renderWithProviders(<SyncStatusManager />);

    await waitFor(() => {
      expect(getByNlddText('TOOI-waardelijsten')).toBeInTheDocument();
    });
    clickRow('TOOI-waardelijsten');

    await waitFor(() => {
      expect(getByNlddText('add')).toBeInTheDocument();
    });
    expect(getByNlddText('soft_delete')).toBeInTheDocument();
  });

  it('sluit het log weer met de knop Sluiten', async () => {
    renderWithProviders(<SyncStatusManager />);

    await waitFor(() => {
      expect(getByNlddText('TOOI-waardelijsten')).toBeInTheDocument();
    });
    clickRow('TOOI-waardelijsten');
    await waitFor(() => {
      expect(getByNlddText('Gemeente Verzonnen')).toBeInTheDocument();
    });

    document
      .querySelector('nldd-sheet nldd-top-title-bar')!
      .dispatchEvent(new CustomEvent('dismiss'));
    await waitFor(() => {
      expect(document.body.innerHTML).not.toContain('Gemeente Verzonnen');
    });
  });
});
