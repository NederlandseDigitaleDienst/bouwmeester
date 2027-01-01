import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * Opens what the address names: `/tasks?task=<id>` in a message on Mattermost,
 * a link someone copied, an answer of the assistant. `params` says which
 * parameter names it on which path.
 *
 * The id leaves the address, so that closing it and reloading does not bring
 * it back. No history step: there was no list before it to go back to.
 */
export function useLinkedDetail(params: Record<string, string>, arrive: (id: string) => void): void {
  const location = useLocation();
  const navigate = useNavigate();
  const param = params[location.pathname];
  const id = param ? new URLSearchParams(location.search).get(param) : null;
  useEffect(() => {
    if (!id) return;
    arrive(id);
    const rest = new URLSearchParams(location.search);
    rest.delete(param);
    navigate({ pathname: location.pathname, search: rest.toString() }, { replace: true, state: location.state });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
}
