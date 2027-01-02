import { useQuery } from '@tanstack/react-query';
import { getKoppelingen, type KoppelingenVan } from '@/api/koppelingen';
import { queryKeys } from '@/hooks/queryKeys';

/** What hangs on a person, an eenheid or a node. */
export const useKoppelingen = (van: KoppelingenVan, id: string) =>
  useQuery({
    queryKey: queryKeys.koppelingen(van, id),
    queryFn: () => getKoppelingen(van, id),
    // Anything in the app can change it, so look again at every opening.
    staleTime: 0,
  });
