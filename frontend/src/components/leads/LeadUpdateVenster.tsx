import { regels } from '@/utils/regels';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Modal } from '@/components/common/Modal';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import {
  useCreateLeadUpdate,
  useEditLeadUpdate,
  useParseLeadUpdate,
  usePublishLeadUpdate,
} from '@/hooks/useLeadUpdates';
import type { LeadUpdatePost } from '@/types';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useFormCheck } from '@/hooks/useFormCheck';
import { Input } from '@/components/common/Input';

interface Draft {
  titel: string;
  body_internal: string;
  body_public: string;
  mail_subject: string;
  mail_to: string[];
  mail_cc: string[];
  source_raw_text: string;
}

const draftVan = (post?: LeadUpdatePost): Draft => ({
  titel: post?.titel ?? '',
  body_internal: post?.body_internal ?? '',
  body_public: post?.body_public ?? '',
  mail_subject: post?.mail_subject ?? '',
  mail_to: post?.mail_to ?? [],
  mail_cc: post?.mail_cc ?? [],
  source_raw_text: '',
});

interface Props {
  leadId: string;
  /** De update om te bewerken; leeg is een nieuwe. */
  post?: LeadUpdatePost;
  publiekVast?: boolean;
  onClose: () => void;
}

/**
 * Een update schrijven of bewerken: voor het team, als mail en voor de publieke pagina.
 *
 * `publiekVast`: uit de lead is een casus gestart, of je bent kijker. Wat hij op de publieke
 * pagina toont ligt dan vast (de backend weigert het): een update
 * met publieke tekst publiceer je niet meer, en van een gepubliceerde update
 * met publieke tekst blijven titel en publieke tekst staan.
 */
export function LeadUpdateVenster({ leadId, post: bewerkt, publiekVast = false, onClose }: Props) {
  const createMutation = useCreateLeadUpdate();
  const editMutation = useEditLeadUpdate();
  const publishMutation = usePublishLeadUpdate();
  const parseMutation = useParseLeadUpdate();
  const editingId = bewerkt?.id ?? null;

  const [draft, setDraft] = useState<Draft>(() => draftVan(bewerkt));
  const [begin] = useState(() => JSON.stringify(draft));
  const [rawText, setRawText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [includeAttachments, setIncludeAttachments] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const mailSubjectRef = useRef<HTMLElement>(null);
  const rawTextRef = useRef<HTMLElement>(null);
  const includeAttachmentsRef = useRef<HTMLElement>(null);
  const fileFieldRef = useRef<HTMLElement & { files?: FileList | File[] }>(null);

  useNlddEvent(mailSubjectRef, 'input', (e) => setDraft((d) => ({ ...d, mail_subject: eventTargetValue(e) })));
  useNlddEvent(rawTextRef, 'input', (e) => setRawText(eventTargetValue(e)));
  useNlddEvent(includeAttachmentsRef, 'change', (e) =>
    setIncludeAttachments((e.target as HTMLInputElement | null)?.checked ?? false),
  );
  useNlddEvent(
    fileFieldRef,
    'change',
    useCallback((e: Event) => {
      const picked = (e.target as { files?: FileList | null } | null)?.files;
      setFiles(picked ? Array.from(picked) : []);
    }, []),
  );

  // Titel en publieke tekst van deze update staan op de pagina en liggen vast.
  const tekstVast = publiekVast && !!bewerkt?.published_at && !!bewerkt.body_public;
  const publicerenVast = publiekVast && !!draft.body_public.trim();

  const runExtract = async (useLeadHistory: boolean) => {
    setError(null);
    try {
      const result = await parseMutation.mutateAsync({
        leadId,
        rawText: rawText || undefined,
        useLeadHistory,
        // Lead-history mode pulls attachments automatically; for raw-input
        // mode it's the user's choice via the checkbox.
        includeAttachments: useLeadHistory ? false : includeAttachments,
        files: files.length ? files : undefined,
      });
      setDraft((d) => ({
        ...d,
        titel: result.titel ?? d.titel,
        body_internal: result.body_internal ?? d.body_internal,
        body_public: result.body_public ?? d.body_public,
        mail_subject: result.mail_subject ?? d.mail_subject,
        mail_to: d.mail_to.length ? d.mail_to : result.suggested_to ?? [],
        mail_cc: d.mail_cc.length ? d.mail_cc : result.suggested_cc ?? [],
        source_raw_text: rawText,
      }));
      // Reset the upload list so the same files don't get re-sent on the
      // next click; the extracted output is now in draft state.
      setFiles([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Een tekst voorstellen is niet gelukt. Probeer het opnieuw.');
    }
  };

  // Tegen dubbelklikken: `bezig` komt pas bij de volgende render.
  const opslaanLoopt = useRef(false);
  const bezig = createMutation.isPending || editMutation.isPending || publishMutation.isPending;
  const { errors, check } = useFormCheck({ titel: !draft.titel.trim() && 'Een titel moet ingevuld zijn.' });
  const handleSave = async (publish: boolean) => {
    if (opslaanLoopt.current || !check()) return;
    opslaanLoopt.current = true;
    const payload = {
      // Wat vastligt niet meesturen, dan blijft de rest te bewaren.
      ...(tekstVast ? {} : { titel: draft.titel, body_public: draft.body_public || null }),
      body_internal: draft.body_internal || null,
      mail_subject: draft.mail_subject || null,
      mail_to: draft.mail_to.length ? draft.mail_to : null,
      mail_cc: draft.mail_cc.length ? draft.mail_cc : null,
    };
    setSaveError(null);
    try {
      if (editingId) {
        await editMutation.mutateAsync({ leadId, postId: editingId, data: payload });
        if (publish) {
          await publishMutation.mutateAsync({ leadId, postId: editingId });
        }
      } else {
        await createMutation.mutateAsync({
          leadId,
          data: {
            ...payload,
            titel: draft.titel,
            body_public: draft.body_public || null,
            source_raw_text: draft.source_raw_text || null,
            publish,
          },
        });
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Opslaan is niet gelukt.');
      return;
    } finally {
      opslaanLoopt.current = false;
    }
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      form
      dirty={JSON.stringify(draft) !== begin || !!rawText.trim() || files.length > 0}
      dismissText="Annuleer"
      size="lg"
      title={bewerkt ? 'Update bewerken' : 'Nieuwe update'}
      closeable={!bezig}
      footer={
        <>
          <NlddButton
            variant="secondary"
            onClick={() => void handleSave(false)}
            disabled={parseMutation.isPending || bezig}
            text="Bewaar als concept"
          />
          <NlddButton
            onClick={() => void handleSave(true)}
            disabled={parseMutation.isPending || bezig || publicerenVast}
            text={editingId ? 'Bewaar en publiceer' : 'Publiceer direct'}
          />
        </>
      }
    >
      <nldd-container gap="16">
        {!editingId && (
          <nldd-box background="base">
            <nldd-container gap="8" padding="8">
              <nldd-form-field label="Waar gaat de update over?">
                <nldd-multi-line-text-field
                  ref={rawTextRef}
                  value={rawText}
                  rows={4}
                  placeholder="Plak een stuk mail of een notitie, of voeg hieronder een bestand toe"
                />
              </nldd-form-field>
              <nldd-container layout="wrap" gap="8" vertical-alignment="center">
                <nldd-file-field ref={fileFieldRef} multiple accept=".pdf,.docx,.doc,.odt,.txt,image/*" accessible-label="Bestand toevoegen" />
                {files.length > 0 && (
                  <nldd-text size="xs" color="secondary">
                    <p>{files.map((f) => f.name).join(', ')}</p>
                  </nldd-text>
                )}
              </nldd-container>
              <nldd-checkbox-field
                ref={includeAttachmentsRef}
                checked={orUndef(includeAttachments)}
                label="Gebruik ook de bijlagen van deze lead"
              />
              <nldd-container layout="wrap" gap="8" vertical-alignment="center">
                <NlddButton
                  size="sm"
                  variant="secondary"
                  startIcon="sparkles"
                  onClick={() => runExtract(false)}
                  disabled={
                    parseMutation.isPending ||
                    (!rawText.trim() && files.length === 0 && !includeAttachments)
                  }
                  text="Schrijf voorstel hieruit"
                />
                <NlddButton
                  size="sm"
                  variant="secondary"
                  startIcon="sparkles"
                  onClick={() => runExtract(true)}
                  disabled={parseMutation.isPending}
                  title="Maakt een voorstel uit de notities, contacten, activiteiten en bijlagen van deze lead"
                  text="Schrijf voorstel uit de lead"
                />
                {parseMutation.isPending && (
                  <nldd-text size="xs" color="secondary"><p>Bezig...</p></nldd-text>
                )}
              </nldd-container>
              {error && (
                <nldd-validation-list>
                  <nldd-validation-item>{error}</nldd-validation-item>
                </nldd-validation-list>
              )}
            </nldd-container>
          </nldd-box>
        )}

        {publiekVast && (
          <nldd-text size="xs" color="secondary">
            <p>
              {tekstVast
                ? 'Uit deze lead is een casus gestart. Titel en publieke tekst van deze update staan op de publieke pagina en zijn niet meer te wijzigen.'
                : 'Uit deze lead is een casus gestart. Een update met publieke tekst kun je als concept bewaren, maar niet meer publiceren.'}
            </p>
          </nldd-text>
        )}

        <Input
          label="Titel"
          value={draft.titel}
          onChange={(e) => setDraft((d) => ({ ...d, titel: e.target.value }))}
          required
          readOnly={tekstVast}
          error={errors.titel}
        />

        <RichTextFormField
          label="Mailtekst voor het team"
          value={draft.body_internal}
          onChange={(v) => setDraft({ ...draft, body_internal: v })}
          rows={6}
        />

        {tekstVast ? (
          <nldd-container gap="4">
            <nldd-text weight="medium"><p>Tekst voor de publieke pagina</p></nldd-text>
            <nldd-text size="sm">
              <p>{regels(draft.body_public)}</p>
            </nldd-text>
          </nldd-container>
        ) : (
          <RichTextFormField
            label="Tekst voor de publieke pagina"
            value={draft.body_public}
            onChange={(v) => setDraft({ ...draft, body_public: v })}
            rows={3}
          />
        )}

        <nldd-container gap="8">
          <nldd-form-field label="Onderwerp van de mail">
            <nldd-text-field ref={mailSubjectRef} value={draft.mail_subject} />
          </nldd-form-field>
          <EmailListInput
            label="Aan"
            value={draft.mail_to}
            onChange={(v) => setDraft({ ...draft, mail_to: v })}
          />
          <EmailListInput
            label="Cc"
            value={draft.mail_cc}
            onChange={(v) => setDraft({ ...draft, mail_cc: v })}
          />
        </nldd-container>

        {saveError && (
          <nldd-validation-list>
            <nldd-validation-item>{saveError}</nldd-validation-item>
          </nldd-validation-list>
        )}

      </nldd-container>
    </Modal>
  );
}

/** Read a plain input/textarea's value out of a native `input`/`change` event. */
function eventTargetValue(e: Event): string {
  return (e.target as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? '';
}

function EmailListInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const [text, setText] = useState(value.join(', '));
  const ref = useRef<HTMLElement>(null);

  // Sync local edit-text with the canonical value when the parent updates
  // it (e.g. after AI suggested recipients land via setDraft). Without this
  // the input keeps showing the previous string until the user focuses+blurs.
  useEffect(() => {
    setText(value.join(', '));
  }, [value]);

  useNlddEvent(ref, 'input', useCallback((e: Event) => setText(eventTargetValue(e)), []));
  useNlddEvent(
    ref,
    'blur',
    useCallback(() => {
      const list = text
        .split(/[,;\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      onChange(list);
      setText(list.join(', '));
    }, [text, onChange]),
  );

  return (
    <nldd-form-field label={label}>
      <nldd-text-field ref={ref} value={text} placeholder="email@example.org, ..." />
    </nldd-form-field>
  );
}
