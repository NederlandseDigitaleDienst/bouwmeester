import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import type { ArriveWithNode } from '@/contexts/NodeDetailContext';

/**
 * A node opens in a window, like a lead, a task and an opdracht. Its address
 * keeps working for every link already out there (mail, Mattermost, search
 * results, bookmarks): it goes to the corpus with the node open.
 */
export function NodeRedirect() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  return <Navigate to="/corpus" replace state={{ openNode: id, nodeTab: params.get('tab') } satisfies ArriveWithNode} />;
}
