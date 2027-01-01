import { Navigate, useSearchParams } from 'react-router-dom';

/** The smoelenboek is the view Mensen now; links already out there keep their circle, eenheid and person. */
export function SmoelenboekRedirect() {
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  const persoon = next.get('persoon');
  next.delete('persoon');
  if (persoon) next.set('person', persoon);
  return <Navigate to={{ pathname: '/people', search: next.toString() }} replace />;
}
