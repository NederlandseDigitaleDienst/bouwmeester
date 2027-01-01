import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { WorkerHeartbeat } from '@/hooks/useAdmin';
import { SystemInfo } from './SystemInfo';

const state = vi.hoisted(() => ({
  workers: [] as unknown[],
  rights: ['config:manage', 'database:backup'],
  isSuperAdmin: true,
  lastExport: null as string | null,
  sha: '',
}));

vi.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasSystemPermission: (p: string) => state.rights.includes(p), isSuperAdmin: state.isSuperAdmin }),
}));
vi.mock('@/hooks/useAdmin', () => ({
  useWorkerHealth: () => ({ data: { workers: state.workers }, isLoading: false }),
  useVersionInfo: () => ({ data: { git_sha: state.sha, build_time: '2027-01-01T18:15:00Z', repo_url: '' }, isLoading: false }),
}));
vi.mock('@/hooks/useBackup', () => ({
  useBackup: () => ({ info: { data: { last_export_at: state.lastExport }, isLoading: false }, make: { isPending: false, mutate: vi.fn() } }),
}));
vi.mock('./MattermostChannelOverview', () => ({ MattermostChannelOverviewTable: () => <p>kanalen</p> }));
vi.mock('./DatabaseRestore', () => ({ DatabaseRestore: () => <p>terugzetten</p> }));

const worker = (loop_name: string, health: WorkerHeartbeat['health'], detail: string | null = null) => ({
  loop_name, health, detail, status: 'ok', seconds_since_last_tick: 600, one_shot: false,
});
const open = () => render(<MemoryRouter><SystemInfo /></MemoryRouter>).container;
const texts = (c: HTMLElement) => [...c.querySelectorAll('nldd-text-cell')].map((e) => e.getAttribute('text'));

beforeEach(() => {
  state.workers = [worker('nieuws', 'healthy', '0 artikelen'), worker('weekbericht', 'disabled')];
  state.rights = ['config:manage', 'database:backup'];
  state.isSuperAdmin = true;
  state.lastExport = null;
  state.sha = '';
});

describe('Systeem', () => {
  it('says in one line that everything works; switched off on purpose is fine', () => {
    expect(texts(open())).toEqual(['Alles werkt', 'Back-up']);
  });

  it('lists only what falters, with the reason', () => {
    state.workers = [worker('nieuws', 'healthy'), worker('fcc_sync', 'stale', 'FCC antwoordt niet.')];
    const c = open();
    expect(texts(c)).toEqual(['1 onderdeel hapert', 'Back-up', 'Opdrachten uit FCC']);
    expect(c.querySelector('[text="Opdrachten uit FCC"]')?.getAttribute('supporting-text')).toBe(
      'Laatst gemeld: 10 minuten geleden. FCC antwoordt niet.',
    );
  });

  it('says when the last backup was made', () => {
    const backup = () => open().querySelector('[text="Back-up"]')?.getAttribute('supporting-text');
    expect(backup()).toBe('Nog niet eerder gemaakt');
    state.lastExport = '2025-01-01T18:30:00Z';
    expect(backup()).toContain('1 jan. 2025');
  });

  it('gives who may only make a backup nothing but that', () => {
    state.rights = ['database:backup'];
    state.isSuperAdmin = false;
    state.sha = 'abc1234';
    const c = open();
    expect(texts(c)).toEqual(['Back-up']);
    expect(c.querySelectorAll('nldd-card')).toHaveLength(0);
    expect(c).not.toHaveTextContent('kanalen');
  });
});
