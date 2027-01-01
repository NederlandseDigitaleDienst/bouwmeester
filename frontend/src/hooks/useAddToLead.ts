import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createLeadActivity, uploadLeadAttachment } from '@/api/leads';
import { queryKeys } from '@/hooks/queryKeys';
import { useToast } from '@/contexts/ToastContext';
import { LeadActivityType } from '@/types';
import { emailToRawText, isEmailFile, parseEmailFile } from '@/utils/emailParser';
import { formatDateTimeLong } from '@/utils/dates';
import { kort } from '@/utils/tekst';

const MAX_ACTIVITY_TEXT = 50_000; // matches backend limit

/**
 * The text of a mail as an activity. Someone outside wrote it, so a link in
 * it must not read as a mention of ours: that would notify people.
 */
export function mailActivityText(text: string): string {
  return text.replace(/\]\(/g, '] (').trim().slice(0, MAX_ACTIVITY_TEXT);
}

/**
 * Puts files on a lead that exists. A mail becomes an activity with its text,
 * and its attachments go along; anything else becomes an attachment.
 */
export function useAddToLead() {
  const queryClient = useQueryClient();
  const { showError, showSuccess } = useToast();
  const [adding, setAdding] = useState(0);

  const addToLead = useCallback(
    async (lead: { id: string; title: string }, files: File[]) => {
      setAdding((n) => n + 1);
      const failed: string[] = [];
      let added = 0;
      const attempt = async (name: string, action: () => Promise<unknown>) => {
        try {
          await action();
          added += 1;
        } catch {
          failed.push(name);
        }
      };

      for (const file of files) {
        if (!isEmailFile(file)) {
          await attempt(file.name, () => uploadLeadAttachment(lead.id, file));
          continue;
        }
        let attachments: File[] = [];
        await attempt(file.name, async () => {
          const email = await parseEmailFile(file);
          attachments = email.attachments;
          await createLeadActivity(lead.id, {
            content: mailActivityText(emailToRawText({ ...email, date: email.date && formatDateTimeLong(email.date) })),
            activity_type: LeadActivityType.EMAIL,
          });
        });
        for (const attachment of attachments) {
          await attempt(attachment.name, () => uploadLeadAttachment(lead.id, attachment));
        }
      }

      setAdding((n) => n - 1);
      if (added > 0) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.leads.all });
        showSuccess(`Toegevoegd aan de lead "${kort(lead.title, 60)}"`);
      }
      if (failed.length > 0) {
        showError(`Niet toegevoegd aan de lead: ${failed.join(', ')}. Een bestand mag maximaal 20 MB zijn.`);
      }
    },
    [queryClient, showError, showSuccess],
  );

  return { addToLead, adding: adding > 0 };
}
