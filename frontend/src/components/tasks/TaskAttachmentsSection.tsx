import { Bijlagen } from '@/components/common/Bijlagen';
import { getTaskAttachmentDownloadUrl } from '@/api/tasks';
import { useAuth } from '@/contexts/AuthContext';
import { useDeleteTaskAttachment, useTaskAttachments } from '@/hooks/useTasks';

/**
 * Bestanden bij een taak. Verwijderen kan wie het bestand plaatste of een
 * beheerder (de backend bewaakt dat ook), net als bij opmerkingen.
 */
export function TaskAttachmentsSection({ taskId }: { taskId: string }) {
  const { data: attachments = [] } = useTaskAttachments(taskId);
  const { person } = useAuth();
  const remove = useDeleteTaskAttachment();
  return (
    <Bijlagen
      bijlagen={attachments.map((att) => ({
        id: att.id,
        naam: att.bestandsnaam,
        grootte: att.bestandsgrootte,
        downloadUrl: getTaskAttachmentDownloadUrl(taskId, att.id),
        magWeg: !person || person.is_admin || (att.uploaded_by_id !== null && att.uploaded_by_id === person.id),
      }))}
      onVerwijder={(attachmentId) => remove.mutateAsync({ taskId, attachmentId })}
    />
  );
}
