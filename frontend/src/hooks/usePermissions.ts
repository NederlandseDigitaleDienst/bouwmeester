import { useAuth } from '@/contexts/AuthContext';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/api/client';
import { useCallback, useMemo } from 'react';

interface MyPermissionsResponse {
  roles: { role_id: string }[];
  permissions: string[];
  system_permissions?: string[];
  managed_subtree_ids?: string[];
}

export function usePermissions() {
  const { person, oidcConfigured } = useAuth();
  const { currentPerson } = useCurrentPerson();

  // In dev mode (no OIDC), fetch permissions for the selected dev person
  const devPersonId = !oidcConfigured ? currentPerson?.id : undefined;

  const { data: devPerms, isLoading } = useQuery({
    queryKey: ['my-permissions', devPersonId],
    queryFn: () =>
      apiGet<MyPermissionsResponse>(`/api/roles/my-permissions?person_id=${devPersonId}`),
    enabled: !!devPersonId,
  });

  const permissions = useMemo(() => {
    if (!oidcConfigured) {
      return new Set(devPerms?.permissions ?? []);
    }
    return new Set(person?.permissions ?? []);
  }, [person?.permissions, oidcConfigured, devPerms?.permissions]);

  // System-level permissions from the backend (apply to all eenheden)
  const systemPermissions = useMemo(() => {
    const raw = !oidcConfigured
      ? devPerms?.system_permissions ?? []
      : person?.system_permissions ?? [];
    return new Set(raw);
  }, [person?.system_permissions, oidcConfigured, devPerms?.system_permissions]);

  // Dev mode (no OIDC): with a person picked, the backend applies that
  // person's rights; without one it allows everything.
  const isSuperAdmin = oidcConfigured
    ? (person?.is_admin ?? false)
    : !devPersonId || (devPerms?.roles ?? []).some((r) => r.role_id === 'super_admin');

  // `isSuperAdmin` first, like `require_permission` on the backend. It also
  // covers dev mode without a picked person, where the set is empty.
  const hasPermission = useCallback(
    (perm: string): boolean => isSuperAdmin || permissions.has(perm),
    [isSuperAdmin, permissions],
  );

  const hasAnyPermission = useCallback(
    (...perms: string[]): boolean => perms.some(hasPermission),
    [hasPermission],
  );

  // Eenheden whose members this person manages, with the same inheritance
  // the backend applies (the eenheid itself or anything above it).
  const managedSubtree = useMemo(() => {
    if (oidcConfigured) return new Set(person?.managed_subtree_ids ?? []);
    if (!devPersonId) return new Set(['*']);
    return new Set(devPerms?.managed_subtree_ids ?? []);
  }, [oidcConfigured, person?.managed_subtree_ids, devPersonId, devPerms?.managed_subtree_ids]);
  const managesEenheid = useCallback(
    (eenheidId: string): boolean =>
      isSuperAdmin || managedSubtree.has('*') || managedSubtree.has(eenheidId),
    [isSuperAdmin, managedSubtree],
  );

  // The login tells which eenheden someone leads; in dev mode the picked person does.
  const leadsAnEenheid = (person?.managed_eenheden?.length ?? 0) > 0 || (!oidcConfigured && managedSubtree.size > 0);

  // Tenant-wide actions (syncs, merges, restoring a backup) need the
  // permission from a system role, not from a role scoped to one eenheid.
  const hasSystemPermission = useCallback(
    (perm: string): boolean => isSuperAdmin || systemPermissions.has(perm),
    [isSuperAdmin, systemPermissions],
  );

  // What belongs to no eenheid is deleted only by its maker or someone with the
  // right for the whole organisation (`require_can_delete` on the backend).
  const myId = oidcConfigured ? person?.id : devPersonId;
  const canDeleteOf = useCallback(
    (
      kind: 'node' | 'opdracht',
      createdById: string | null | undefined,
      ...eenheidIds: (string | null | undefined)[]
    ): boolean => {
      if (eenheidIds.some(Boolean)) return hasPermission(`${kind}:delete`);
      const isMaker = !!createdById && createdById === myId;
      return hasSystemPermission(`${kind}:delete`) || (isMaker && hasAnyPermission(`${kind}:create`, `${kind}:delete`));
    },
    [hasPermission, hasAnyPermission, hasSystemPermission, myId],
  );

  return {
    /** Dev mode only: after login the rights come with the person. */
    isLoading,
    canDeleteOf,
    hasPermission,
    hasAnyPermission,
    hasSystemPermission,
    managesEenheid,
    leadsAnEenheid,
    isSuperAdmin,
    permissions,
  };
}
