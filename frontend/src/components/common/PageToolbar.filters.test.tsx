import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { PageToolbar } from './PageToolbar';

const field = (name: string) => <nldd-text key={name}><p>{name}</p></nldd-text>;
/** Whether a filter stands in the same row as the search field. */
const besideSearch = (container: HTMLElement) =>
  !!container.querySelector('nldd-search-field')!.closest('nldd-container[layout="wrap"]')!.querySelector('nldd-text');

it('keeps two filters beside the search field and puts more together on a line below', () => {
  const search = { value: '', onChange: () => undefined, label: 'Zoek' };
  const { container, rerender } = render(<PageToolbar search={search} filters={<>{field('a')}{field('b')}</>} />);
  expect(besideSearch(container)).toBe(true);
  rerender(<PageToolbar search={search} filters={<>{field('a')}{false}{field('b')}{field('c')}</>} />);
  expect(besideSearch(container)).toBe(false);
  expect(container.querySelectorAll('nldd-text')).toHaveLength(3);
});
