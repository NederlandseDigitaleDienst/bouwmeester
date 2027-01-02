import { Vinkje } from '@/components/common/Vinkje';
import { useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { getMailbriefUrl } from '@/api/initiatieven';
import {
  useInitiatiefUpdates,
  useKlaarOmTeDelen,
  useVrijgegevenVragen,
  useCreateInitiatiefUpdate,
  useEditInitiatiefUpdate,
  usePublishInitiatiefUpdate,
  useUnpublishInitiatiefUpdate,
  useDeleteInitiatiefUpdate,
} from '@/hooks/useInitiatieven';
import type { InitiatiefDetail, InitiatiefUpdatePost, PubliekeCasus, PubliekeVraag } from '@/types';
import { heeftVerwijzing, VERWIJZING_MELDING } from '@/utils/publiekeTekst';
import { KlaarOmTeDelen } from './KlaarOmTeDelen';
import { Modal } from '@/components/common/Modal';
import { DetailSection } from '@/components/common/DetailSection';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { ActionMenu, type MenuAction } from '@/components/nldd/ActionMenu';
import { kort } from '@/utils/tekst';
import { NlddButton } from '@/components/nldd/NlddButton';
import { formatDateShort, formatDateTimeLong } from '@/utils/dates';
import { richTextToPlain } from '@/utils/richtext';
import { PageToolbar } from '@/components/common/PageToolbar';
import { useFormCheck } from '@/hooks/useFormCheck';
import { Input } from '@/components/common/Input';

/**
 * The "Updates" tab: posts for the public page. A draft stays here; a
 * published one appears on `/c/:slug` as soon as the public page is on.
 *
 * Van wat nog werk vraagt naar wat af is: eerst de concepten, dan "Klaar om
 * te delen" (afgeronde onderzoeksvragen en casussen met hun lessen), dan wat
 * er gepubliceerd is. Een rij is kort; de tekst lees je in het venster.
 * Bij wat klaar is, schrijf je daar de tekst voor buiten en geef je het vrij.
 * Een update neemt vrijgegeven vragen en casussen
 * mee; in een nieuwe update staat niets vooraf aangevinkt, je kiest zelf wat
 * meegaat. Een gepubliceerde update is ook als mailbrief te downloaden,
 * een concept voor Outlook zonder ontvangers.
 */
export function InitiatiefUpdates({ initiatief }: { initiatief: InitiatiefDetail }) {
  const canEdit =
    initiatief.access_level === 'eigenaar' || initiatief.access_level === 'contributor';
  const { data: posts = [] } = useInitiatiefUpdates(initiatief.id);
  const { data: vragen = [] } = useVrijgegevenVragen(initiatief.id);
  const { data: klaar } = useKlaarOmTeDelen(initiatief.id);
  // De casussen die een update kan meenemen: afgerond en vrijgegeven.
  const casussen = (klaar?.casussen ?? []).filter((c) => c.published_at);
  const createMutation = useCreateInitiatiefUpdate();
  const editMutation = useEditInitiatiefUpdate();
  const publishMutation = usePublishInitiatiefUpdate();
  const unpublishMutation = useUnpublishInitiatiefUpdate();
  const deleteMutation = useDeleteInitiatiefUpdate();

  const [composing, setComposing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ titel: string; body: string; vraagIds: string[]; casusIds: string[] }>({
    titel: '',
    body: '',
    vraagIds: [],
    casusIds: [],
  });
  const [gelezenId, setGelezenId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  // Titel en tekst gaan naar buiten: geen @- of #-verwijzing (de backend
  // weigert hem ook).
  const verwijzing = heeftVerwijzing(draft.titel, draft.body);
  const bezig = createMutation.isPending || editMutation.isPending || publishMutation.isPending;
  const { errors, check } = useFormCheck(
    {
      titel: !draft.titel.trim() && 'Een titel moet ingevuld zijn.',
      // De melding zelf staat er al zodra de verwijzing getypt is.
      verwijzing: verwijzing && VERWIJZING_MELDING,
    },
    composing,
  );

  const concepts = posts.filter((p) => !p.published_at);
  // Het nieuwste bovenaan, op de dag van publiceren: daar staat de datum bij.
  const published = posts
    .filter((p) => p.published_at)
    .sort((a, b) => b.published_at!.localeCompare(a.published_at!));

  const startCompose = () => {
    // Niets vooraf aangevinkt: je kiest zelf wat meegaat.
    setDraft({ titel: '', body: '', vraagIds: [], casusIds: [] });
    setEditingId(null);
    setComposing(true);
  };

  const stopCompose = () => {
    setComposing(false);
    setEditingId(null);
  };

  const post = posts.find((p) => p.id === editingId);
  const gewijzigd =
    draft.titel !== (post?.titel ?? '') ||
    richTextToPlain(draft.body) !== richTextToPlain(post?.body ?? '') ||
    draft.vraagIds.join() !== (post?.vragen ?? []).map((v) => v.id).join() ||
    draft.casusIds.join() !== (post?.casussen ?? []).map((c) => c.id).join();

  const startEdit = (post: InitiatiefUpdatePost) => {
    setDraft({
      titel: post.titel,
      body: post.body ?? '',
      vraagIds: post.vragen.map((v) => v.id),
      casusIds: post.casussen.map((c) => c.id),
    });
    setEditingId(post.id);
    setComposing(true);
  };

  // Tegen dubbelklikken: `bezig` komt pas bij de volgende render.
  const opslaanLoopt = useRef(false);
  const handleSave = async (publish: boolean) => {
    if (opslaanLoopt.current || !check()) return;
    opslaanLoopt.current = true;
    try {
      await saveDraft(publish);
      stopCompose();
    } catch {
      // De melding is al getoond; de tekst blijft staan.
    } finally {
      opslaanLoopt.current = false;
    }
  };

  const saveDraft = async (publish: boolean) => {
    if (editingId) {
      await editMutation.mutateAsync({
        initiatiefId: initiatief.id,
        postId: editingId,
        data: { titel: draft.titel, body: draft.body || null, vraag_ids: draft.vraagIds, casus_ids: draft.casusIds },
      });
      if (publish) {
        await publishMutation.mutateAsync({
          initiatiefId: initiatief.id,
          postId: editingId,
        });
      }
    } else {
      await createMutation.mutateAsync({
        initiatiefId: initiatief.id,
        data: {
          titel: draft.titel,
          body: draft.body || null,
          publish,
          vraag_ids: draft.vraagIds,
          casus_ids: draft.casusIds,
        },
      });
    }
  };

  const handlePublish = (post: InitiatiefUpdatePost) =>
    publishMutation.mutate({
      initiatiefId: initiatief.id,
      postId: post.id,
    });

  const handleUnpublish = (post: InitiatiefUpdatePost) =>
    unpublishMutation.mutate({
      initiatiefId: initiatief.id,
      postId: post.id,
    });

  const handleDelete = async () => {
    if (!confirmDelete) return;
    try {
      await deleteMutation.mutateAsync({
        initiatiefId: initiatief.id,
        postId: confirmDelete,
      });
    } catch {
      // De melding is al getoond.
    }
    setConfirmDelete(null);
  };

  const gelezen = posts.find((p) => p.id === gelezenId);
  const acties = (post: InitiatiefUpdatePost): MenuAction[] => {
    const isPublished = !!post.published_at;
    return [
      { text: 'Bewerken', icon: 'pencil', onSelect: () => { setGelezenId(null); startEdit(post); } },
      // Een .eml: Outlook opent hem als concept, zonder ontvangers.
      ...(isPublished ? [{ text: 'Mailbrief voor Outlook', icon: 'envelope', href: getMailbriefUrl(initiatief.id, post.id) }] : []),
      isPublished
        ? { text: 'Terugtrekken naar concept', icon: 'eye-slash', onSelect: () => handleUnpublish(post) }
        : { text: 'Publiceren', icon: 'eye', onSelect: () => handlePublish(post) },
      { text: 'Verwijderen', icon: 'trash', onSelect: () => { setGelezenId(null); setConfirmDelete(post.id); }, destructive: true },
    ];
  };
  const lijst = (rijen: InitiatiefUpdatePost[], label: string) => (
    <Lijst rijen={rijen} label={label} wat="updates">
      {(post) => (
        <LijstRij
          key={post.id}
          titel={post.titel}
          feiten={[kort(richTextToPlain(post.body ?? '').trim(), 100), meegenomen(post)]}
          datum={post.published_at ? { tekst: formatDateShort(post.published_at) } : undefined}
          // Een concept open je om eraan te werken, een update om hem te lezen.
          onOpen={() => (canEdit && !post.published_at ? startEdit(post) : setGelezenId(post.id))}
          acties={canEdit ? acties(post) : undefined}
        />
      )}
    </Lijst>
  );

  return (
    <nldd-container gap="32" sm-gap="24">
      <PageToolbar
        note={<PublicPageNote initiatief={initiatief} />}
        add={canEdit && { text: 'Nieuwe update', onClick: startCompose }}
      />
      {composing && (
        <Modal
          form
          dirty={gewijzigd}
          open
          onClose={stopCompose}
          title={editingId ? 'Update bewerken' : 'Nieuwe update'}
          dismissText="Annuleer"
          size="lg"
          placement="right"
          footer={
            <>
              <NlddButton
                variant="secondary"
                size="sm"
                onClick={() => handleSave(false)}
                disabled={bezig}
                text="Bewaar als concept"
              />
              <NlddButton
                size="sm"
                onClick={() => handleSave(true)}
                disabled={bezig}
                text={editingId ? 'Bewaar en publiceer' : 'Publiceer direct'}
              />
            </>
          }
        >
          <nldd-container gap="16">
            <Input
              label="Titel"
              value={draft.titel}
              onChange={(e) => setDraft({ ...draft, titel: e.target.value })}
              required
              autoFocus
              error={errors.titel}
            />
            <RichTextFormField
              label="Inhoud"
              value={draft.body}
              onChange={(value) => setDraft({ ...draft, body: value })}
              rows={4}
              placeholder="Wat is er nieuw? Deze tekst gaat naar buiten: geen namen of verwijzingen met @ of #."
            />
            {verwijzing && (
              <nldd-text size="xs" color="critical">
                <p>{VERWIJZING_MELDING}</p>
              </nldd-text>
            )}
            <Kiezen
              titel="Beantwoorde onderzoeksvragen"
              leeg="Nog geen vrijgegeven vragen. Geef een afgeronde vraag vrij onder Klaar om te delen."
              items={vragen.map((v) => ({ id: v.id, label: v.vraag, al: v.in_gepubliceerde_update }))}
              gekozen={draft.vraagIds}
              onChange={(vraagIds) => setDraft({ ...draft, vraagIds })}
            />
            <Kiezen
              titel="Afgeronde casussen en lessen"
              leeg="Nog geen vrijgegeven casussen. Geef een afgeronde casus vrij onder Klaar om te delen."
              items={casussen.map((c) => ({ id: c.id, label: c.public_title ?? c.titel, al: c.in_gepubliceerde_update }))}
              gekozen={draft.casusIds}
              onChange={(casusIds) => setDraft({ ...draft, casusIds })}
            />
          </nldd-container>
        </Modal>
      )}

      {concepts.length > 0 && (
        <DetailSection onPage title="Concepten" count={concepts.length}>{lijst(concepts, 'Concepten')}</DetailSection>
      )}

      <KlaarOmTeDelen initiatief={initiatief} canEdit={canEdit} />

      <DetailSection onPage title="Gepubliceerd" count={published.length}>
        {published.length > 0 ? lijst(published, 'Gepubliceerde updates') : (
          <nldd-text size="sm" color="secondary"><p>Nog geen updates gepubliceerd</p></nldd-text>
        )}
      </DetailSection>

      {gelezen && (
        <Modal
          open
          onClose={() => setGelezenId(null)}
          title={gelezen.titel}
          entityLabel="Update"
          largeTitle
          size="lg"
          placement="right"
          toolbar={canEdit && <ActionMenu slot="toolbar" accessibleLabel={`Acties voor ${gelezen.titel}`} actions={acties(gelezen)} />}
        >
          <UpdateTekst post={gelezen} />
        </Modal>
      )}

      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={handleDelete}
        title="Update verwijderen"
        confirmLabel="Verwijder update"
        cancelLabel="Behoud update"
        variant="danger"
        loading={deleteMutation.isPending}
      >
        Weet je zeker dat je deze update wilt verwijderen?
      </ConfirmDialog>
    </nldd-container>
  );
}

/** "2 vragen, 1 casus": wat er onder de tekst van de update staat. */
function meegenomen({ vragen, casussen }: InitiatiefUpdatePost): string {
  return [
    vragen.length > 0 && `${vragen.length} ${vragen.length === 1 ? 'vraag' : 'vragen'}`,
    casussen.length > 0 && `${casussen.length} ${casussen.length === 1 ? 'casus' : 'casussen'}`,
  ].filter(Boolean).join(', ');
}

/** Een update zoals hij ook buiten te lezen is, met wanneer en door wie hij naar buiten ging. */
function UpdateTekst({ post }: { post: InitiatiefUpdatePost }) {
  return (
    <nldd-container gap="24">
      {post.published_at && (
        <nldd-text size="sm" color="secondary">
          <p>{formatDateTimeLong(post.published_at)}{post.published_by_naam && ` · ${post.published_by_naam}`}</p>
        </nldd-text>
      )}
      {post.body && <RichTextDisplay content={post.body} />}
      {post.vragen.length > 0 && <VragenInUpdate vragen={post.vragen} />}
      {post.casussen.length > 0 && <CasussenInUpdate casussen={post.casussen} />}
    </nldd-container>
  );
}

/**
 * Wat de update meeneemt: vrijgegeven vragen of casussen. Wat niet
 * vrijgegeven is, staat hier niet; dat blijft binnen.
 */
function Kiezen({
  titel,
  leeg,
  items,
  gekozen,
  onChange,
}: {
  titel: string;
  leeg: string;
  items: { id: string; label: string; al: boolean }[];
  gekozen: string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <nldd-container gap="4">
      <nldd-text size="sm" weight="medium">
        <p>{titel}</p>
      </nldd-text>
      {items.length === 0 ? (
        <nldd-text size="xs" color="secondary">
          <p>{leeg}</p>
        </nldd-text>
      ) : (
        items.map((item) => (
          <Vinkje
            key={item.id}
            label={item.label}
            uitleg={item.al ? 'Stond al in een gepubliceerde update' : undefined}
            checked={gekozen.includes(item.id)}
            onChange={(aan) => onChange(aan ? [...gekozen, item.id] : gekozen.filter((id) => id !== item.id))}
          />
        ))
      )}
    </nldd-container>
  );
}

/** De vragen onder een update, zoals ze ook buiten staan. */
function VragenInUpdate({ vragen }: { vragen: PubliekeVraag[] }) {
  return (
    <DetailSection title="Beantwoorde onderzoeksvragen">
      {vragen.map((v) => (
        <nldd-container key={v.id} gap="2">
          <nldd-text size="sm" weight="medium"><p>{v.vraag}</p></nldd-text>
          <RichTextDisplay content={v.antwoord} />
          {v.verslag && (
            <nldd-text size="xs" color="secondary"><p>{`Met onderzoeksverslag: ${v.verslag.bestandsnaam}`}</p></nldd-text>
          )}
        </nldd-container>
      ))}
    </DetailSection>
  );
}

/** De casussen onder een update, zoals ze ook buiten staan. */
function CasussenInUpdate({ casussen }: { casussen: PubliekeCasus[] }) {
  return (
    <DetailSection title="Afgeronde casussen">
      {casussen.map((c) => (
        <nldd-container key={c.id} gap="2">
          <nldd-text size="sm" weight="medium">
            <p>{c.titel}</p>
          </nldd-text>
          <RichTextDisplay content={c.resultaat} />
          {c.lessen && (
            <>
              <nldd-text size="sm" color="secondary">
                <p><strong>Wat we leerden:</strong></p>
              </nldd-text>
              <RichTextDisplay content={c.lessen} />
            </>
          )}
        </nldd-container>
      ))}
    </DetailSection>
  );
}

/**
 * Where a published update ends up. Without this the tab says "publiceren"
 * while nothing may be public at all: the page is opt-in and off by default.
 */
function PublicPageNote({ initiatief }: { initiatief: InitiatiefDetail }) {
  if (initiatief.public_page_enabled && initiatief.slug) {
    return (
      <nldd-container layout="row" gap="4" vertical-alignment="center">
        <nldd-text size="xs" color="secondary"><p>Gepubliceerde updates staan op</p></nldd-text>
        <nldd-link
          href={`/c/${initiatief.slug}`}
          target="_blank"
          size="xs"
          text={`/c/${initiatief.slug}`}
          end-icon="external-link"
        />
      </nldd-container>
    );
  }
  return (
    <nldd-text size="xs" color="secondary">
      <p>
        De publieke pagina staat uit, dus gepubliceerde updates zijn nog nergens te zien. Zet
        hem aan onder Instellingen.
      </p>
    </nldd-text>
  );
}
