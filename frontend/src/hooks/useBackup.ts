import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { exportDatabase, getDatabaseInfo } from '@/api/import-export';
import { useToast } from '@/contexts/ToastContext';
import { queryKeys } from './queryKeys';

/** When the last backup was made, and a way to make one now. */
export function useBackup(enabled = true) {
  const { showError, showSuccess } = useToast();
  const client = useQueryClient();
  const info = useQuery({ queryKey: queryKeys.admin.database(), queryFn: getDatabaseInfo, enabled });
  const make = useMutation({
    mutationFn: exportDatabase,
    onSuccess: () => {
      showSuccess('De back-up is klaar. Het bestand wordt gedownload.');
      void client.invalidateQueries({ queryKey: queryKeys.admin.database() });
    },
    onError: (e) => showError(e instanceof Error ? e.message : 'De back-up maken is niet gelukt'),
  });
  return { info, make };
}
