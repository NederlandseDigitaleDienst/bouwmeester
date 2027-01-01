import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { clickNldd, getByNlddLabel, getByNlddText, renderWithProviders } from '@/test/utils';
import {
  getSyncChanges,
  getSyncRuns,
  getSyncStatus,
  requestSync,
  type SyncChange,
  type SyncRun,
  type SyncSource,
} from '@/api/syncStatus';
import { ToastProvider } from '@/contexts/ToastContext';
import { SyncStatusManager } from './SyncStatusManager';
import { changeSubject, changeText, lastRunText, runResult } from './syncText';

vi.mock('@/api/syncStatus', () => ({
  getSyncStatus: vi.fn(),
  getSyncRuns: vi.fn(async () => []),
  getSyncChanges: vi.fn(async () => []),
  requestSync: vi.fn(async () => ({})),
  requestAllSyncs: vi.fn(async () => ({})),
}));

const run = (values: Partial<SyncRun> = {}): SyncRun => ({
  id: 'run-1',
  status: 'ok',
  forced: false,
  created_at: '2026-05-09T08:00:00Z',
  started_at: '2026-05-09T08:00:00Z',
  finished_at: '2026-05-09T08:01:00Z',
  size: 100,
  added: 0,
  changed: 0,
  ended: 0,
  warnings: [],
  notes: [],
  message: null,
  ...values,
});

const source = (values: Partial<SyncSource> = {}): SyncSource => ({
  bron: 'tooi',
  naam: 'Proeforganisaties',
  gebruik: 'Voor de proef.',
  every_hours: 168,
  state: 'ok',
  in_use: 1437,
  in_use_label: 'organisaties',
  last_run: run(),
  last_good_at: '2026-05-09T08:01:00Z',
  last_change_at: null,
  next_run_at: null,
  ...values,
});

const held = source({
  bron: 'rio',
  naam: 'Proefdomeinen',
  state: 'held',
  last_run: run({ status: 'held', message: 'De bron gaf 50 regels, de vorige keer waren het er 100.' }),
});

const change = (values: Partial<SyncChange>): SyncChange => ({
  id: 'c1',
  run_id: 'run-1',
  action: 'add',
  onderwerp: null,
  organisatie: null,
  before: null,
  after: null,
  note: null,
  created_at: '2026-05-09T08:00:00Z',
  ...values,
});

async function show(sources: SyncSource[], open_reconciliations = 0, open_vertrek = 0) {
  vi.mocked(getSyncStatus).mockResolvedValue({ sources, open_reconciliations, open_vertrek });
  renderWithProviders(<ToastProvider><SyncStatusManager /></ToastProvider>);
  await waitFor(() => expect(getByNlddText(sources[0].naam)).toBeInTheDocument());
}

describe('SyncStatusManager', () => {
  beforeEach(() => vi.clearAllMocks());

  it('zegt per bron wat we eraan hebben en wanneer hij liep', async () => {
    await show([source()]);
    const html = document.body.innerHTML;
    expect(html).toContain('1.437 organisaties · Opgehaald');
    expect(html).not.toContain('nldd-tag');
    expect(html).not.toContain('aandacht');
    expect(html).not.toContain('dubbel');
  });

  it('zet wat aandacht vraagt bovenaan', async () => {
    await show([source(), held], 3, 2);
    const html = document.body.innerHTML;
    expect(html).toContain('1 bron vraagt aandacht');
    expect(html).toContain('2 mensen zijn waarschijnlijk vertrokken');
    expect(html).toContain('3 organisaties staan er mogelijk dubbel in');
    expect(html.indexOf('Proefdomeinen')).toBeLessThan(html.indexOf('Proeforganisaties'));
  });

  it('laat in het paneel zien wat er veranderde en haalt op als je dat vraagt', async () => {
    vi.mocked(getSyncChanges).mockResolvedValue([change({ onderwerp: 'Gemeente Verzonnen' })]);
    vi.mocked(getSyncRuns).mockResolvedValue([run({ added: 1 })]);
    await show([source({ last_run: run({ notes: ['Niets bijzonders.'] }) })]);
    clickNldd(getByNlddLabel('Proeforganisaties'));
    await waitFor(() => expect(getByNlddText('Gemeente Verzonnen')).toBeInTheDocument());
    expect(getByNlddText('Niets bijzonders.')).toBeInTheDocument();
    expect(screen.getByText('Elke week')).toBeInTheDocument();
    expect(document.querySelector('nldd-sheet')!.innerHTML).not.toContain('Toch verwerken');

    clickNldd(getByNlddText('Haal nu op'));
    await waitFor(() => expect(requestSync).toHaveBeenCalledWith('tooi', false));
  });

  it('verwerkt een tegengehouden resultaat pas na bevestiging', async () => {
    await show([held]);
    clickNldd(getByNlddLabel('Proefdomeinen'));
    await waitFor(() => expect(getByNlddText('Dit resultaat is niet verwerkt')).toBeInTheDocument());
    clickNldd(getByNlddText('Toch verwerken'));
    expect(requestSync).not.toHaveBeenCalled();
    clickNldd(getByNlddText('Verwerk toch'));
    await waitFor(() => expect(requestSync).toHaveBeenCalledWith('rio', true));
  });
});

describe('syncText', () => {
  it('vat een ronde samen', () => {
    expect(runResult(run())).toBe('Niets veranderd');
    expect(runResult(run({ added: 1200, ended: 2 }))).toBe('1.200 toegevoegd, 2 beëindigd');
    expect(runResult(run({ status: 'aborted' }))).toBe('Afgebroken');
  });

  it('noemt het ophalen en niet de laatste wijziging', () => {
    expect(lastRunText(source({ state: 'queued' }))).toBe('Staat klaar om op te halen');
    expect(lastRunText(source({ state: 'never', last_good_at: null }))).toBe('Nog niet opgehaald');
    expect(lastRunText(source({ state: 'never', last_good_at: null, every_hours: null }))).toBe('Vaste lijst');
  });

  it('vertaalt een wijziging zonder namen uit de code', () => {
    expect(changeText(change({ action: 'rename', before: { naam: 'Oud' } }))).toMatch(/Hernoemd: heette Oud$/);
    expect(changeText(change({ action: 'enrich', after: { oin: '1', fte_aantal: 2 } }))).toMatch(/Aangevuld: OIN, fte$/);
    expect(changeText(change({ action: 'enrich', after: { domeinen: ['a.nl'] }, before: { domeinen: ['b.nl'] } })))
      .toMatch(/erbij: a\.nl; eraf: b\.nl$/);
    expect(changeText(change({ organisatie: 'Proefzaken', after: { functietitel: 'Minister' } })))
      .toMatch(/Toegevoegd: Minister, Proefzaken$/);
    expect(changeText(change({ action: 'iets_nieuws' }))).toMatch(/Bijgewerkt$/);
    expect(changeSubject(change({ after: { naam: 'Weg' } }))).toBe('Weg');
  });
});
