import { describe, expect, it } from 'vitest';
import { previewText } from './richtext';

describe('previewText', () => {
  it.each([
    ['▎ Het waterschap belt terug\n▎ over de proef', 'Het waterschap belt terug over de proef'],
    ['> Het waterschap belt terug\n>\n> > eerder', 'Het waterschap belt terug eerder'],
    ['│ geplakt', 'geplakt'],
    ['## Afspraken\n\n- bellen\n  - mailen\n* [x] klaar\n1. plannen', 'Afspraken bellen mailen klaar plannen'],
    ['Kop\n===\ntekst\n\n---\n\nmeer', 'Kop tekst meer'],
    ['**Let\nop:** ~~oud~~ _nieuw_ `code`', 'Let op: oud nieuw code'],
    ['Zie [de notitie](https://example.nl/a) van [@Sam Voorbeeld](user:1)', 'Zie de notitie van @Sam Voorbeeld'],
    ['```json\n{"a": 1}\n```', '{"a": 1}'],
    ['| Wie | Wat |\n|---|:--:|\n| Sam | belt |', 'Wie, Wat Sam, belt'],
    ['\\[intern\\] regel  \ntwee\\\ndrie', '[intern] regel twee drie'],
    ['{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"▎ oud"}]}]}', 'oud'],
  ])('maakt van %j één regel', (tekst, regel) => expect(previewText(tekst)).toBe(regel));

  it('laat gewone tekst staan', () => {
    for (const t of ['2026 was druk - echt', '-5 graden', '#beleid', '3.5 miljoen', 'a | b', 'snake_case_naam']) expect(previewText(t)).toBe(t);
    expect(previewText(null)).toBe('');
  });
});
