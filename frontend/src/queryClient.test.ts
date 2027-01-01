import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/client';
import { createQueryClient } from './queryClient';

describe('queryClient', () => {
  const askAgain = async (error: Error) => {
    const client = createQueryClient();
    client.setQueryData(['lead'], 'old');
    await client
      .fetchQuery({ queryKey: ['lead'], queryFn: () => Promise.reject(error), staleTime: 0, retry: false })
      .catch(() => undefined);
    return client.getQueryData(['lead']);
  };

  it.each([403, 404])('forgets what it knew after a %i', async (status) => {
    expect(await askAgain(new ApiError(status, 'x', {}))).toBeUndefined();
  });

  it('keeps showing it when the server is out of reach', async () => {
    expect(await askAgain(new Error('offline'))).toBe('old');
  });
});
