import { regels } from '@/utils/regels';
import { kort } from '@/utils/tekst';
import { richTextToPlain } from '@/utils/richtext';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DetailSection } from '@/components/common/DetailSection';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { Icon } from '@/components/nldd/Icon';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { getLeadUpdateEmlUrl } from '@/api/leadUpdates';
import {
  useCreateLeadUpdate,
  useDeleteLeadUpdate,
  useEditLeadUpdate,
  useLeadUpdates,
  useParseLeadUpdate,
  usePublishLeadUpdate,
  useUnpublishLeadUpdate,
} from '@/hooks/useLeadUpdates';
import { formatDateLong } from '@/utils/dates';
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

const emptyDraft = (): Draft => ({
  titel: '',
  body_internal: '',
  body_public: '',
  mail_subject: '',
  mail_to: [],
  mail_cc: [],
  source_raw_text: '',
});

/**
 * `publiekVast`: uit de lead is een casus gestart, of je bent kijker. Wat hij op de publieke
 * pagina toont ligt dan vast (de backend weigert het): een update
 * met publieke tekst publiceer je niet meer, en van een gepubliceerde update
 * met publieke tekst blijven titel en publieke tekst staan.
 */
export function LeadUpdatesSection({ leadId, publiekVast = false }: { leadId: string; publiekVast?: boolean }) {
  const { data: posts = [] } = useLeadUpdates(leadId);
  const createMutation = useCreateLeadUpdate();
  const editMutation = useEditLeadUpdate();
  const publishMutation = usePublishLeadUpdate();
  const unpublishMutation = useUnpublishLeadUpdate();
  const deleteMutation = useDeleteLeadUpdate();
  const parseMutation = useParseLeadUpdate();

  const [composing, setComposing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [rawText, setRawText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [includeAttachments, setIncludeAttachments] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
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

  const concepts = posts.filter((p) => !p.published_at);
  const published = posts.filter((p) => p.published_at);
  const opDePagina = (p: LeadUpdatePost) => !!p.published_at && !!p.body_public;
  const bewerkt = editingId ? posts.find((p) => p.id === editingId) : undefined;
  // Titel en publieke tekst van deze update staan op de pagina en liggen vast.
  const tekstVast = publiekVast && !!bewerkt && opDePagina(bewerkt);
  const publicerenVast = publiekVast && !!draft.body_public.trim();

  const startCompose = () => {
    setDraft(emptyDraft());
    setRawText('');
    setFiles([]);
    setIncludeAttachments(false);
    setEditingId(null);
    setComposing(true);
    setError(null);
    setSaveError(null);
  };

  const startEdit = (post: LeadUpdatePost) => {
    setDraft({
      titel: post.titel,
      body_internal: post.body_internal ?? '',
      body_public: post.body_public ?? '',
      mail_subject: post.mail_subject ?? '',
      mail_to: post.mail_to ?? [],
      mail_cc: post.mail_cc ?? [],
      source_raw_text: '',
    });
    setRawText('');
    setFiles([]);
    setEditingId(post.id);
    setComposing(true);
    setError(null);
    setSaveError(null);
  };

  const cancel = () => {
    setComposing(false);
    setEditingId(null);
    setError(null);
    setSaveError(null);
  };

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
      setError(err instanceof Error ? err.message : 'Onbekende fout bij AI-extract.');
    }
  };

  // Tegen dubbelklikken: `bezig` komt pas bij de volgende render.
  const opslaanLoopt = useRef(false);
  const bezig = createMutation.isPending || editMutation.isPending || publishMutation.isPending;
  const { errors, check } = useFormCheck({ titel: !draft.titel.trim() && 'Een titel moet ingevuld zijn.' }, composing);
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
    cancel();
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    try {
      await deleteMutation.mutateAsync({ leadId, postId: confirmDelete });
    } catch {
      // De melding is al getoond.
    }
    setConfirmDelete(null);
  };

  return (
    <DetailSection title="Updates">
      <nldd-container layout="row" gap="8" vertical-alignment="center" padding-bottom="8">
        <nldd-text size="xs" color="secondary">
          <p>{posts.length === 0 ? 'Nog geen updates' : `${posts.length} totaal`}</p>
        </nldd-text>
        {!composing && (
          <NlddButton variant="secondary" size="sm" onClick={startCompose} text="Nieuwe update" />
        )}
      </nldd-container>

      {composing && (
        <nldd-card background="tinted">
          <nldd-container gap="12" padding="12" padding-bottom="20">
            {!editingId && (
              <nldd-box background="base">
                <nldd-container gap="8" padding="8">
                  <nldd-form-field label="Ruwe invoer (plak tekst, of upload bestand)">
                    <nldd-multi-line-text-field
                      ref={rawTextRef}
                      value={rawText}
                      rows={4}
                      placeholder="Plak hier een mailfragment, gespreksnotitie, of korte beschrijving..."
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
                    label="Neem bestaande bijlagen op deze lead mee (screenshots, documenten)"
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
                      text="AI: extract uit invoer"
                    />
                    <NlddButton
                      size="sm"
                      variant="secondary"
                      startIcon="sparkles"
                      onClick={() => runExtract(true)}
                      disabled={parseMutation.isPending}
                      title="Genereer een update op basis van notities, contacten, recente activity én bestaande bijlagen op deze lead"
                      text="AI: uit lead-historie"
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
              label="Interne mailtekst (voor team)"
              value={draft.body_internal}
              onChange={(v) => setDraft({ ...draft, body_internal: v })}
              rows={6}
            />

            {tekstVast ? (
              <nldd-container gap="4">
                <nldd-text weight="medium"><p>Publieke samenvatting (community-pagina)</p></nldd-text>
                <nldd-text size="sm">
                  <p>{regels(draft.body_public)}</p>
                </nldd-text>
              </nldd-container>
            ) : (
              <RichTextFormField
                label="Publieke samenvatting (community-pagina)"
                value={draft.body_public}
                onChange={(v) => setDraft({ ...draft, body_public: v })}
                rows={3}
              />
            )}

            <nldd-container gap="8">
              <nldd-form-field label="Mail-onderwerp">
                <nldd-text-field ref={mailSubjectRef} value={draft.mail_subject} />
              </nldd-form-field>
              <EmailListInput
                label="To"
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

            <nldd-container layout="row" gap="8" horizontal-alignment="right">
              <NlddButton variant="secondary" size="sm" onClick={cancel} text="Annuleer" />
              <NlddButton
                variant="secondary"
                size="sm"
                onClick={() => handleSave(false)}
                disabled={parseMutation.isPending || bezig}
                text="Bewaar als concept"
              />
              <NlddButton
                size="sm"
                onClick={() => handleSave(true)}
                disabled={parseMutation.isPending || bezig || publicerenVast}
                text={editingId ? 'Bewaar en publiceer' : 'Publiceer direct'}
              />
            </nldd-container>
          </nldd-container>
        </nldd-card>
      )}

      {concepts.length > 0 && (
        <nldd-container gap="4" padding-bottom="12">
          <nldd-text size="xs" color="secondary"><p>Concepten</p></nldd-text>
          <nldd-list appearance="box-tinted" dividers="always" accessible-label="Conceptupdates">
            {concepts.map((post) => (
              <UpdateRow
                key={post.id}
                leadId={leadId}
                post={post}
                onEdit={() => startEdit(post)}
                onPublish={() =>
                  publishMutation.mutate({ leadId, postId: post.id })
                }
                onUnpublish={() =>
                  unpublishMutation.mutate({ leadId, postId: post.id })
                }
                onDelete={() => setConfirmDelete(post.id)}
                publicerenVast={publiekVast && !!post.body_public}
              />
            ))}
          </nldd-list>
        </nldd-container>
      )}

      {published.length > 0 && (
        <nldd-container gap="4">
          <nldd-text size="xs" color="secondary"><p>Gepubliceerd</p></nldd-text>
          <nldd-list appearance="box-tinted" dividers="always" accessible-label="Gepubliceerde updates">
            {published.map((post) => (
              <UpdateRow
                key={post.id}
                leadId={leadId}
                post={post}
                onEdit={() => startEdit(post)}
                onPublish={() =>
                  publishMutation.mutate({ leadId, postId: post.id })
                }
                onUnpublish={() =>
                  unpublishMutation.mutate({ leadId, postId: post.id })
                }
                onDelete={() => setConfirmDelete(post.id)}
                publicerenVast={publiekVast && !!post.body_public}
              />
            ))}
          </nldd-list>
        </nldd-container>
      )}

      <ConfirmDialog
        open={!!confirmDelete}
        title="Update verwijderen?"
        confirmLabel="Verwijder update"
        cancelLabel="Behoud update"
        onConfirm={handleDelete}
        onClose={() => setConfirmDelete(null)}
        variant="danger"
      >
        Weet je zeker dat je deze update wilt verwijderen?
      </ConfirmDialog>
    </DetailSection>
  );
}

/** Read a plain input/textarea's value out of a native `input`/`change` event. */
function eventTargetValue(e: Event): string {
  return (e.target as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? '';
}

function UpdateRow({
  leadId,
  post,
  onEdit,
  onPublish,
  onUnpublish,
  onDelete,
  publicerenVast,
}: {
  leadId: string;
  post: LeadUpdatePost;
  onEdit: () => void;
  onPublish: () => void;
  onUnpublish: () => void;
  onDelete: () => void;
  /** Publiceren kan niet meer (zie publiekVast); depubliceren wel. */
  publicerenVast: boolean;
}) {
  const isPublished = !!post.published_at;

  const editRef = useRef<HTMLElement>(null);
  const publishRef = useRef<HTMLElement>(null);
  const deleteRef = useRef<HTMLElement>(null);

  useNlddEvent(editRef, 'click', useCallback(() => onEdit(), [onEdit]));
  useNlddEvent(publishRef, 'click', useCallback(() => (isPublished ? onUnpublish() : onPublish()), [isPublished, onUnpublish, onPublish]));
  useNlddEvent(deleteRef, 'click', useCallback(() => onDelete(), [onDelete]));

  return (
    <nldd-list-item>
      <nldd-text-cell width="full" text={post.titel}>
        <p slot="supporting-text">
          {isPublished
            ? `Gepubliceerd ${formatDateLong(post.published_at!)}${post.published_by_naam ? ` · ${post.published_by_naam}` : ''}`
            : `Concept · ${formatDateLong(post.created_at)}`}
          {post.body_public && (
            <>
              <br />
              {kort(richTextToPlain(post.body_public))}
            </>
          )}
        </p>
      </nldd-text-cell>
      <nldd-list-item-segment href={getLeadUpdateEmlUrl(leadId, post.id)} accessible-label="Download .eml voor Outlook" title="Download .eml — opent als nieuw concept in Outlook (Windows) met onderwerp en ontvangers ingevuld">
        <Icon name="envelope" size="sm" />
        Outlook
      </nldd-list-item-segment>
      <nldd-list-item-segment ref={editRef} button accessible-label="Bewerken">
        <Icon name="pencil" size="sm" />
      </nldd-list-item-segment>
      <nldd-list-item-segment
        ref={publishRef}
        button
        accessible-label={isPublished ? 'Depubliceren' : 'Publiceren'}
        {...(!isPublished && publicerenVast ? { disabled: true as const } : {})}
      >
        <Icon name={isPublished ? 'eye-slash' : 'globe'} size="sm" />
      </nldd-list-item-segment>
      <nldd-list-item-segment ref={deleteRef} button accessible-label="Verwijderen">
        <Icon name="trash" size="sm" />
      </nldd-list-item-segment>
    </nldd-list-item>
  );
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
