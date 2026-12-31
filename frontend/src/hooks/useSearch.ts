import { useQuery } from '@tanstack/react-query';
import { search } from '@/api/search';
import { useDebounce } from '@/hooks/useDebounce';
import { queryKeys } from '@/hooks/queryKeys';
import type { SearchResultType } from '@/types';

export function useSearch(query: string, resultTypes?: SearchResultType[]) {
  const debouncedQuery = useDebounce(query, 300);

  const result = useQuery({
    queryKey: queryKeys.search(debouncedQuery, resultTypes),
    queryFn: () => search(debouncedQuery, resultTypes),
    enabled: debouncedQuery.length >= 2,
  });
  // Typed, but not asked yet: nothing found is not the answer then.
  return { ...result, isWaiting: query !== debouncedQuery && query.length >= 2 };
}
