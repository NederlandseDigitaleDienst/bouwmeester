import { Navigate, useParams } from 'react-router-dom';

/** The address of a samenwerkingsverband opens its window over the list, like `NodeRedirect` does for a node. */
export function SamenwerkingsverbandRedirect() {
  const { id = '' } = useParams<{ id: string }>();
  return <Navigate to={`/samenwerkingsverbanden?verband=${encodeURIComponent(id)}`} replace />;
}
