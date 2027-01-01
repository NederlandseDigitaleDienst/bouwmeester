import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from './usePermissions';

/** Each of these opens at least one part of Beheer. */
const ADMIN_PERMISSIONS = [
  'whitelist:manage',
  'people:manage',
  'config:manage',
  'database:backup',
  'people:assign_role',
  'org:manage',
  'audit:read',
];

/** Whether someone has anything to do in Beheer; who leads an eenheid decides on its teamverzoeken there. */
export function useAdminAccess(): boolean {
  const { person } = useAuth();
  const { hasAnyPermission } = usePermissions();
  return hasAnyPermission(...ADMIN_PERMISSIONS) || (person?.managed_eenheden?.length ?? 0) > 0;
}
