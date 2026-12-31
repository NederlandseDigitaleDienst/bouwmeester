import { afterEach, describe, expect, it, vi } from 'vitest';
import { getNodeNeighbors, getNodes } from './nodes';

function answer(respond: (url: URL) => unknown) {
  const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(respond(new URL(url)))));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe('getNodes', () => {
  it('reads on until it has every node', async () => {
    const all = Array.from({ length: 1203 }, (_, i) => ({ id: String(i) }));
    const fetchMock = answer((url) => {
      const skip = Number(url.searchParams.get('skip'));
      return all.slice(skip, skip + Number(url.searchParams.get('limit')));
    });
    expect(await getNodes()).toHaveLength(1203);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('asks once for a search', async () => {
    const fetchMock = answer(() => []);
    await getNodes(undefined, 'AI');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('getNodeNeighbors', () => {
  it('gives the nodes themselves, each once', async () => {
    answer(() => ({
      node: { id: 'a' },
      neighbors: [
        { node: { id: 'b' }, edge: { id: '1' } },
        { node: { id: 'b' }, edge: { id: '2' } },
        { node: { id: 'c' }, edge: { id: '3' } },
      ],
    }));
    expect((await getNodeNeighbors('a')).map((n) => n.id)).toEqual(['b', 'c']);
  });
});
