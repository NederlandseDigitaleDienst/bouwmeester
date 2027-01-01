import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { applyOptimistic, withChange } from './optimistic';

describe('withChange', () => {
  const data = { issues: [{ id: 'i', tasks: [{ id: 'a', status: 'open' }, { id: 'b', status: 'open' }] }] };

  it('changes the row wherever it is and leaves the others alone', () => {
    const next = withChange(data, 'a', { status: 'done' });
    expect(next.issues[0].tasks[0].status).toBe('done');
    expect(next.issues[0].tasks[1]).toBe(data.issues[0].tasks[1]);
    expect(data.issues[0].tasks[0].status).toBe('open');
  });

  it('is the same object without the row, and adds no fields the row lacks', () => {
    expect(withChange(data, 'x', { status: 'done' })).toBe(data);
    expect(withChange(data, 'a', { secret: 1 })).toBe(data);
  });
});

describe('applyOptimistic', () => {
  const setup = () => {
    const client = new QueryClient();
    client.setQueryData(['tasks'], [{ id: 'a', status: 'open' }, { id: 'b', status: 'open' }]);
    const change = (id: string) => applyOptimistic(client, { id, fields: { status: 'done' }, within: [['tasks']] });
    const status = () => client.getQueryData<{ status: string }[]>(['tasks'])?.map((t) => t.status);
    return { client, change, status };
  };

  it('shows the change at once and puts it back on undo', async () => {
    const { change, status } = setup();
    const shown = await change('a');
    expect(status()).toEqual(['done', 'open']);
    shown.undo();
    expect(status()).toEqual(['open', 'open']);
  });

  it('fetches again only after the last change', async () => {
    const { client, change } = setup();
    const first = await change('a');
    const second = await change('b');
    first.settle([]);
    expect(client.getQueryState(['tasks'])?.isInvalidated).toBe(false);
    second.settle([]);
    expect(client.getQueryState(['tasks'])?.isInvalidated).toBe(true);
  });

  it('puts nothing back after a logout', async () => {
    const { client, change, status } = setup();
    const shown = await change('a');
    client.clear();
    shown.undo();
    expect(status()).toBeUndefined();
  });
});
