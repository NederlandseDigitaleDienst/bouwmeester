import { describe, expect, it } from 'vitest';
import type { NavItem } from './navItems';
import { currentTab, pickTabs, replaceTab } from './phoneTabs';

const item = (to: string): NavItem => ({ to, icon: 'inbox', label: to, group: 'werk' });
const ALL = ['/corpus', '/tasks', '/organisatie', '/opdrachten', '/initiatieven', '/docs'].map(item);
const paths = (items: NavItem[]) => items.map((i) => i.to);

describe('pickTabs', () => {
  it('gives everyone the same three to start with', () => {
    expect(paths(pickTabs(ALL))).toEqual(['/tasks', '/initiatieven', '/corpus']);
  });

  it('keeps the chosen order', () => {
    expect(paths(pickTabs(ALL, ['/docs', '/tasks', '/opdrachten']))).toEqual(['/docs', '/tasks', '/opdrachten']);
  });

  it('fills up what someone may not see', () => {
    const items = ALL.filter((i) => i.to !== '/corpus');
    expect(paths(pickTabs(items))).toEqual(['/tasks', '/initiatieven', '/organisatie']);
    expect(paths(pickTabs(items, ['/corpus', '/docs']))).toEqual(['/docs', '/tasks', '/initiatieven']);
  });
});

it('a chosen smoelenboek or orgplaat is now the organisation, once', () => {
  expect(paths(pickTabs(ALL, ['/smoelenboek', '/orgplaat', '/docs']))).toEqual(['/organisatie', '/docs', '/tasks']);
});

it('chosen debatten and kamerstukken are one tab', () => {
  expect(paths(pickTabs([...ALL, item('/parlementair')], ['/debatten', '/parlementair', '/docs']))).toEqual(['/parlementair', '/docs', '/tasks']);
});

describe('replaceTab', () => {
  it('never puts a place in two tabs', () => {
    expect(replaceTab(['/a', '/b', '/c'], 0, '/d')).toEqual(['/d', '/b', '/c']);
    expect(replaceTab(['/a', '/b', '/c'], 0, '/c')).toEqual(['/c', '/b', '/a']);
  });
});

describe('currentTab', () => {
  const tabs = ['/', '/tasks', '/corpus', '/initiatieven', '/meer'].map(item);
  it.each([
    ['/', '/'],
    ['/tasks', '/tasks'],
    ['/nodes/1', '/corpus'],
    ['/initiatieven/1/leads', '/initiatieven'],
    ['/organisatie', '/meer'],
    ['/smoelenboek', '/meer'],
    ['/samenwerkingsverbanden/1', '/meer'],
    ['/admin', '/meer'],
    ['/meer', '/meer'],
  ])('%s belongs to %s', (path, tab) => expect(currentTab(path, tabs)).toBe(tab));
});
