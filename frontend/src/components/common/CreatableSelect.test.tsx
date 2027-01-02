import { describe, it, expect, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { CreatableSelect } from './CreatableSelect';

const OPTIONS = [
  { value: 'a', label: 'Dienst Toeslagen' },
  { value: 'b', label: 'Belastingdienst' },
  { value: 'c', label: 'Kadaster' },
];

/**
 * What the browser sends per keystroke: the combo box's own CustomEvent with
 * the typed text, then the native InputEvent from its inner <input>, which is
 * composed and reaches the host too, without a value.
 */
function type(comboBox: Element, text: string) {
  act(() => {
    comboBox.dispatchEvent(new CustomEvent('input', { detail: { value: text } }));
    comboBox.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  });
}

const itemTexts = (container: HTMLElement) =>
  [...container.querySelectorAll('nldd-menu-item')].map((i) => i.getAttribute('text'));

describe('CreatableSelect', () => {
  it('filters on what was typed, not on the native event that follows it', () => {
    const { container } = render(
      <CreatableSelect value="" onChange={vi.fn()} options={OPTIONS} />,
    );
    type(container.querySelector('nldd-combo-box')!, 'dienst');
    expect(itemTexts(container)).toEqual(['Dienst Toeslagen', 'Belastingdienst']);
  });

  it('finds an option by its afkorting, and puts that one first', () => {
    const { container } = render(
      <CreatableSelect
        value=""
        onChange={vi.fn()}
        options={[
          { value: '1', label: 'Commissie genetische modificatie', aliases: 'COGEM' },
          { value: '2', label: 'Rijksorganisatie Innovatie', aliases: 'ODI' },
        ]}
      />,
    );
    type(container.querySelector('nldd-combo-box')!, 'odi');
    expect(itemTexts(container)).toEqual(['Rijksorganisatie Innovatie', 'Commissie genetische modificatie']);
    // The element filters too, and only finds it with this.
    expect(container.querySelector('nldd-menu-item')!.getAttribute('aliases')).toBe('ODI');
  });

  it('does not clear a chosen value while typing', () => {
    const onClear = vi.fn();
    const { container } = render(
      <CreatableSelect value="c" onChange={vi.fn()} onClear={onClear} options={OPTIONS} />,
    );
    type(container.querySelector('nldd-combo-box')!, 'Kad');
    expect(onClear).not.toHaveBeenCalled();
  });

  /** The clear button: the combo box empties itself, then sends both events. */
  const pressClear = (el: Element) =>
    act(() => {
      Object.assign(el, { value: '', text: '' });
      el.dispatchEvent(new CustomEvent('input', { detail: { value: '' } }));
      el.dispatchEvent(new CustomEvent('change', { detail: { value: '' } }));
    });

  it('clearing an optional field reaches the caller without an onClear', () => {
    const onChange = vi.fn();
    const { container } = render(<CreatableSelect value="c" onChange={onChange} options={OPTIONS} />);
    pressClear(container.querySelector('nldd-combo-box')!);
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('puts the value of a required field back when it is left empty', () => {
    const onChange = vi.fn();
    const { container } = render(
      <CreatableSelect value="c" onChange={onChange} options={OPTIONS} required />,
    );
    const el = container.querySelector('nldd-combo-box') as HTMLElement & { value: string; text: string };
    pressClear(el);
    expect(onChange).not.toHaveBeenCalled();
    expect(el.text).toBe('');
    act(() => void el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect([el.value, el.text]).toEqual(['c', 'Kadaster']);
  });

  it('shows an option without a value as the placeholder, not as a choice', () => {
    const { container } = render(
      <CreatableSelect value="" onChange={vi.fn()} options={[{ value: '', label: 'Alle diensten' }, ...OPTIONS]} />,
    );
    const el = container.querySelector('nldd-combo-box') as HTMLElement & { text: string };
    expect(el.getAttribute('placeholder')).toBe('Alle diensten');
    expect(el.text || '').toBe('');
  });

  it('resets a plain list to its own empty option', () => {
    const onChange = vi.fn();
    const { container } = render(
      <CreatableSelect
        value="a"
        onChange={onChange}
        options={[{ value: '', label: 'Alle diensten' }, ...OPTIONS]}
        searchable={false}
      />,
    );
    expect([...container.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Alle diensten',
      'Dienst Toeslagen',
      'Belastingdienst',
      'Kadaster',
    ]);
    act(() => {
      container
        .querySelector('nldd-dropdown')!
        .dispatchEvent(new CustomEvent('change', { detail: { value: '' } }));
    });
    expect(onChange).toHaveBeenCalledWith('');
  });

  describe('with a long list', () => {
    const MANY = Array.from({ length: 200 }, (_, i) => ({ value: `${i}`, label: `Persoon ${i}` }));

    it('only has the chosen option in the page until someone touches the field', () => {
      const { container } = render(<CreatableSelect value="7" onChange={vi.fn()} options={MANY} />);
      expect(itemTexts(container)).toEqual(['Persoon 7']);
    });

    it.each(['focusin', 'pointerdown'])('has all of them during the %s itself', (event) => {
      const { container } = render(<CreatableSelect value="" onChange={vi.fn()} options={MANY} />);
      const field = container.querySelector('nldd-combo-box')!;
      expect(itemTexts(container)).toEqual([]);
      let during = 0;
      field.addEventListener(event, () => (during = itemTexts(container).length));
      act(() => void field.dispatchEvent(new Event(event, { bubbles: true, composed: true })));
      expect(during).toBe(200);
    });
  });
});
