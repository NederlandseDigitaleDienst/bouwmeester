import { QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/client';

/** The server says this is not there, or not for this person (any more). */
const isGone = (error: unknown) => error instanceof ApiError && (error.status === 403 || error.status === 404);

/**
 * What the server answered, in the memory of this tab and nowhere else. It
 * stays for half an hour after the last screen that showed it, so going back to
 * a screen shows it at once while the newest version is on its way.
 */
export function createQueryClient() {
  return new QueryClient({
    queryCache: new QueryCache({
      // Without this React Query keeps showing the last answer next to the error.
      onError: (error, query) => {
        if (isGone(error) && query.state.data !== undefined) query.setState({ data: undefined, dataUpdatedAt: 0 });
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 30 * 60_000,
        // Asking again does not change a "no".
        retry: (failures, error) => failures < 1 && !isGone(error),
        refetchOnWindowFocus: true,
      },
    },
  });
}

export const queryClient = createQueryClient();
