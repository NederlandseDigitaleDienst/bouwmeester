import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useNavItems } from './navItems';
import { usePhoneTabs } from './phoneTabs';

const state = vi.hoisted(() => ({ rechten: [] as string[], beheer: false, tabs: {} as Record<string, string[]> }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: (p: string) => state.rechten.includes(p) }) }));
vi.mock('@/hooks/useAdminAccess', () => ({ useAdminAccess: () => state.beheer }));
vi.mock('@/hooks/useSmoelenboek', () => ({ useMijnKringen: () => ({ data: [] }) }));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => ({ currentPersonId: 'p1' }) }));
vi.mock('@/store/phoneNav', () => ({ usePhoneNavStore: (pick: (s: object) => unknown) => pick({ tabs: state.tabs }) }));

const ALLES = ['node:read', 'task:read', 'org:read', 'opdracht:read', 'samenwerkingsverband:read'];
const namen = (items: { label: string }[]) => items.map((i) => i.label);

describe('het menu', () => {
  beforeEach(() => Object.assign(state, { rechten: ALLES, beheer: false, tabs: {} }));

  it('heeft zeven plekken, en Beheer alleen voor wie daar iets te doen heeft', () => {
    const collega = renderHook(() => useNavItems()).result.current;
    expect(namen(collega.navItems)).toEqual(['Inbox', 'Taken', 'Initiatieven', 'Corpus', 'Kamer', 'Opdrachten', 'Organisatie']);
    expect(namen(collega.bottomNavItems)).toEqual(['Handleiding', 'Instellingen']);
    state.beheer = true;
    expect(namen(renderHook(() => useNavItems()).result.current.bottomNavItems)).toEqual(['Handleiding', 'Instellingen', 'Beheer']);
  });

  it('houdt Organisatie voor wie alleen samenwerkingsverbanden mag zien', () => {
    state.rechten = ['samenwerkingsverband:read'];
    expect(namen(renderHook(() => useNavItems()).result.current.navItems)).toEqual(['Inbox', 'Initiatieven', 'Organisatie']);
  });

  it('laat de handleiding een eigen tab op de telefoon zijn, en dan niet ook achter Meer', () => {
    const standaard = renderHook(() => usePhoneTabs()).result.current;
    expect(namen(standaard.tabs)).toEqual(['Inbox', 'Taken', 'Initiatieven', 'Corpus', 'Meer']);
    expect(namen(standaard.rest)).toEqual(['Kamer', 'Opdrachten', 'Organisatie']);
    state.tabs = { p1: ['/docs', '/tasks', '/samenwerkingsverbanden'] };
    const eigen = renderHook(() => usePhoneTabs()).result.current;
    expect(namen(eigen.tabs)).toEqual(['Inbox', 'Handleiding', 'Taken', 'Organisatie', 'Meer']);
    expect(namen(eigen.bottom)).toEqual(['Instellingen']);
  });
});
