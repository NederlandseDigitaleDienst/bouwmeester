import { afterEach, expect, it, vi } from 'vitest';
import { askBeforeLeaving, guardLeaving } from './leaving';

const releases: (() => void)[] = [];
const guard = (ask: (next: () => void) => void) => {
  const release = guardLeaving(ask);
  releases.push(release);
  return release;
};
afterEach(() => releases.splice(0).forEach((release) => release()));

it('goes on at once when no window is open', () => {
  const next = vi.fn();
  askBeforeLeaving(next);
  expect(next).toHaveBeenCalledOnce();
});

it('asks every window, the top one first, and goes on only after the last yes', () => {
  const answers: (() => void)[] = [];
  const asked: string[] = [];
  guard((go) => { asked.push('onder'); answers.push(go); });
  guard((go) => go());
  guard((go) => { asked.push('boven'); answers.push(go); });
  const next = vi.fn();
  askBeforeLeaving(next);
  expect(asked).toEqual(['boven']);
  answers[0]();
  expect(asked).toEqual(['boven', 'onder']);
  expect(next).not.toHaveBeenCalled();
  answers[1]();
  expect(next).toHaveBeenCalledOnce();
});

it('asks nothing of a window that is closed', () => {
  const ask = vi.fn();
  guard(ask)();
  const next = vi.fn();
  askBeforeLeaving(next);
  expect(ask).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledOnce();
});
