import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { DetailMetadataGrid } from './DetailMetadataGrid';

it('leaves out a field without a value, label and all', () => {
  const { container } = render(
    <DetailMetadataGrid
      items={[
        { label: 'Onderdeel van', value: false },
        { label: 'OIN', value: '' },
        { label: 'Website', value: null },
        { label: 'FTE', value: 0 },
      ]}
    />,
  );
  expect(container.textContent).toBe('FTE0');
});
