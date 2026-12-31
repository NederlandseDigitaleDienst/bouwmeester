import { describe, expect, it, vi } from 'vitest';
import { clickNldd, getByNlddText, renderWithProviders } from '@/test/utils';
import { AutoTagDialog } from './AutoTagDialog';

describe('AutoTagDialog', () => {
  it('has the suggestions selected that arrive after it was mounted', () => {
    const onAccept = vi.fn();
    const props = { onClose: vi.fn(), onSkip: vi.fn(), onAccept };
    const { rerender } = renderWithProviders(
      <AutoTagDialog {...props} open={false} matchedTags={[]} suggestedNewTags={[]} />,
    );
    rerender(<AutoTagDialog {...props} open matchedTags={['AI']} suggestedNewTags={['Wetgeving']} />);
    clickNldd(getByNlddText('Toevoegen (2)'));
    expect(onAccept).toHaveBeenCalledWith([
      { name: 'AI', isNew: false },
      { name: 'Wetgeving', isNew: true },
    ]);
  });
});
