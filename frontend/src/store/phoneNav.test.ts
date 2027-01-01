import { beforeEach, describe, expect, it } from 'vitest';
import { usePhoneNavStore } from './phoneNav';

const item = (n: number) => ({ to: `/nodes/${n}`, text: `Node ${n}`, kind: 'Dossier' });
const store = () => usePhoneNavStore.getState();

describe('phoneNav', () => {
  beforeEach(() => usePhoneNavStore.setState({ tabs: {}, recent: {} }));

  it('keeps the last five, newest first and each once', () => {
    [1, 2, 3, 4, 5, 6, 3].forEach((n) => store().addRecent('a', item(n)));
    expect(store().recent.a.map((r) => r.text)).toEqual(['Node 3', 'Node 6', 'Node 5', 'Node 4', 'Node 2']);
  });

  it('keeps people on one device apart', () => {
    store().addRecent('a', item(1));
    store().setTabs('a', ['/docs']);
    expect(store().recent.b).toBeUndefined();
    expect(store().tabs.b).toBeUndefined();
  });

  it('forgets what was opened on logout, not the chosen tabs', () => {
    store().addRecent('a', item(1));
    store().setTabs('a', ['/docs']);
    store().clearRecent();
    expect(store().recent).toEqual({});
    expect(store().tabs.a).toEqual(['/docs']);
  });

  it('goes back to the standard tabs', () => {
    store().setTabs('a', ['/docs']);
    store().setTabs('a', null);
    expect('a' in store().tabs).toBe(false);
  });
});
