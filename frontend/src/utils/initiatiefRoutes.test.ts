import { describe, expect, it } from 'vitest';
import { formerTabTarget, initiatiefPath, isInitiatiefTab, isLeadDropPath } from './initiatiefRoutes';

describe('initiatiefPath', () => {
  it('leaves the default leads tab out of the path', () => {
    expect(initiatiefPath('abc')).toBe('/initiatieven/abc');
    expect(initiatiefPath('abc', 'leads')).toBe('/initiatieven/abc');
  });

  it('puts any other tab in the path', () => {
    expect(initiatiefPath('abc', 'beleid')).toBe('/initiatieven/abc/beleid');
  });
});

describe('isInitiatiefTab', () => {
  it('knows the tabs and nothing else', () => {
    expect(isInitiatiefTab('mensen')).toBe(true);
    expect(isInitiatiefTab('backlog')).toBe(false);
    expect(isInitiatiefTab('leden')).toBe(false);
    expect(isInitiatiefTab(undefined)).toBe(false);
  });
});

describe('formerTabTarget', () => {
  it('sends a former tab to the view it became', () => {
    expect(formerTabTarget('abc', 'backlog', '')).toBe('/initiatieven/abc/casussen?weergave=backlog');
    expect(formerTabTarget('abc', 'regelritme', '')).toBe('/initiatieven/abc/casussen?weergave=regelritme');
    expect(formerTabTarget('abc', 'rollen', '')).toBe('/initiatieven/abc/mensen?weergave=cirkel');
  });

  it('sends Signalen to Beleid', () => {
    expect(formerTabTarget('abc', 'signalen', '')).toBe('/initiatieven/abc/beleid');
  });

  it('keeps what the link pointed at', () => {
    expect(formerTabTarget('abc', 'rollen', '?weergave=lijst&rol=r1')).toBe('/initiatieven/abc/mensen?weergave=lijst&rol=r1');
    expect(formerTabTarget('abc', 'rollen', '?persoon=p1')).toBe('/initiatieven/abc/mensen?persoon=p1&weergave=cirkel');
  });

  it('leaves the rest alone', () => {
    expect(formerTabTarget('abc', 'mensen', '')).toBeNull();
    expect(formerTabTarget('abc', 'constructor', '')).toBeNull();
    expect(formerTabTarget('abc', undefined, '')).toBeNull();
  });
});

describe('isLeadDropPath', () => {
  it('accepts the overview and a leads tab', () => {
    expect(isLeadDropPath('/initiatieven')).toBe(true);
    expect(isLeadDropPath('/initiatieven/')).toBe(true);
    expect(isLeadDropPath('/initiatieven/abc')).toBe(true);
    expect(isLeadDropPath('/initiatieven/abc/leads')).toBe(true);
  });

  it('rejects the other tabs, where a new lead would surprise', () => {
    expect(isLeadDropPath('/initiatieven/abc/instellingen')).toBe(false);
    expect(isLeadDropPath('/initiatieven/abc/updates')).toBe(false);
  });

  it('rejects the rest of the app', () => {
    expect(isLeadDropPath('/corpus')).toBe(false);
    expect(isLeadDropPath('/initiatievenlijst')).toBe(false);
  });
});
