import { describe, expect, it, vi } from 'vitest';
import { cachedPathTemplate, compilePathTemplate, PathTemplateError } from './pathTemplate';

const A = { x: 10, y: 20, w: 100, h: 50 };
const B = { x: 300, y: 400, w: 80, h: 40 };

describe('compilePathTemplate', () => {
  it('fills in fields of both boxes', () => {
    const p = compilePathTemplate('M{A.x+A.w},{A.y+98} H{B.x+60} V{B.y-2}');
    expect(p(A, B)).toBe('M110,118 H360 V398');
  });

  it('follows precedence and parentheses', () => {
    expect(compilePathTemplate('M{A.x+A.w/2},{(A.y+A.h)*2}')(A, B)).toBe('M60,140');
    expect(compilePathTemplate('M{2*(B.x-A.x)/4},0')(A, B)).toBe('M145,0');
  });

  it('handles unary minus and decimals', () => {
    expect(compilePathTemplate('M{-A.x+0.5},{-(A.y)}')(A, B)).toBe('M-9.5,-20');
  });

  it('rounds to two decimals, so interpolated boxes stay readable', () => {
    expect(compilePathTemplate('M{A.x/3},0')(A, B)).toBe('M3.33,0');
  });

  it('copies a template without braces unchanged', () => {
    expect(compilePathTemplate('M0,0 L10,10 Z')(A, B)).toBe('M0,0 L10,10 Z');
  });

  it('reflects the boxes it is called with on every frame', () => {
    const p = compilePathTemplate('M{A.x},{B.y}');
    expect(p({ ...A, x: 1 }, { ...B, y: 2 })).toBe('M1,2');
    expect(p({ ...A, x: 5 }, { ...B, y: 6 })).toBe('M5,6');
  });

  it.each([
    ['{window.alert(1)}'],
    ['M{A.constructor}'],
    ['M{A.xx}'],
    ['M{C.x}'],
    ['M{A.x;1}'],
    ['M{A.x+}'],
    ['M{(A.x}'],
    ['M{A.x)}'],
    ['M{A.x'],
    ['M}0'],
    ['M{A.x}<script>'],
    ['M{A.x} url(x)'],
    ['M{A["x"]}'],
    ['M{A.x**2}'],
    ['M{}'],
  ])('rejects %s', (template) => {
    expect(() => compilePathTemplate(template)).toThrow(PathTemplateError);
  });
});

describe('cachedPathTemplate', () => {
  it('returns null for an invalid template instead of throwing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(cachedPathTemplate('M{nope}')).toBeNull();
    warn.mockRestore();
  });

  it('returns the same function for the same template', () => {
    expect(cachedPathTemplate('M{A.x},0')).toBe(cachedPathTemplate('M{A.x},0'));
  });
});
