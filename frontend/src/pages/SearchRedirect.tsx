import { Navigate, useSearchParams } from 'react-router-dom';
import { arriveWithSearch } from '@/hooks/useSearchWindow';

/**
 * Searching happens in one window over the page you are on. The address of the
 * former search page keeps working for links from the assistant and bookmarks.
 */
export function SearchRedirect() {
  const [params] = useSearchParams();
  return <Navigate to="/" replace state={arriveWithSearch(params.get('q') ?? '')} />;
}
