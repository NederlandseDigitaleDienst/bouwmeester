import { InstellingenBlok } from '@/components/common/InstellingenBlok';
import { useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Modal } from '@/components/common/Modal';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { eventValue, orUndef, useNlddEvent } from '@/components/nldd/events';
import { useDebounce } from '@/hooks/useDebounce';
import {
  useCasusChannels,
  useCreateCasusChannelLink,
  useCreateInitiatiefChannelLink,
  useCreateLeadChannelLink,
  useDeleteChannelLink,
  useInitiatiefChannels,
  useLeadChannels,
  useSearchMattermostChannels,
  useUpdateChannelLink,
  type ChannelScope,
} from '@/hooks/useMattermostChannels';
import type {
  MattermostChannelLink,
  MattermostChannelSearchResult,
} from '@/api/mattermostChannels';
import { DetailSection } from '@/components/common/DetailSection';
import { NlddButton } from '@/components/nldd/NlddButton';

type Scope = ChannelScope;

interface Props {
  scope: Scope;
  /**
   * Mag koppelen, wijzigen en ontkoppelen. Bij een casus niet voor een
   * kijker van het initiatief; de backend weigert dan ook (403).
   */
  kanBeheren?: boolean;
  /**
   * In een detailvenster opent Toevoegen in de voet het venster om een kanaal
   * te koppelen, en staat er zonder kanaal niets. Een initiatief heeft zijn
   * eigen knop.
   */
  koppelen?: boolean;
  onKoppelenKlaar?: () => void;
}

/** Wat een kanaal zonder koppeling hier zou doen, per scope. */
const LEEG_UITLEG: Record<Scope['type'], string> = {
  initiatief: 'Bouwmeester leest mee in gekoppelde kanalen en stelt nieuwe leads voor.',
  lead: 'Berichten in gekoppelde kanalen worden notities op deze lead.',
  casus: 'Bouwmeester zet de voortgang van de casus in een privékanaal: fase en onderzoeksvragen.',
};

const STANDUP_UITLEG =
  'Wie in een stand-upkanaal een bericht schrijft, krijgt van Bouwmeester een privébericht met updates voor de leads van dit initiatief. Pas na een reactie daarop komen ze bij de lead. In het kanaal staan deze voorstellen niet.';

export function MattermostChannelsSection({ scope, kanBeheren = true, koppelen: koppelt = false, onKoppelenKlaar }: Props) {
  const initiatiefQuery = useInitiatiefChannels(
    scope.type === 'initiatief' ? scope.id : undefined,
  );
  const leadQuery = useLeadChannels(
    scope.type === 'lead' ? scope.id : undefined,
  );
  const casusQuery = useCasusChannels(
    scope.type === 'casus' ? scope.id : undefined,
  );
  const query =
    scope.type === 'initiatief' ? initiatiefQuery : scope.type === 'lead' ? leadQuery : casusQuery;
  const [pickerOpen, setPickerOpen] = useState(false);

  const updateMutation = useUpdateChannelLink(scope);
  const deleteMutation = useDeleteChannelLink(scope);
  const [ontkoppelen, setOntkoppelen] = useState<MattermostChannelLink | null>(null);

  const koppelen = kanBeheren && (
    <NlddButton variant="secondary" size="sm" startIcon="plus" onClick={() => setPickerOpen(true)} text="Kanaal koppelen" />
  );
  const inhoud = (
    <>
      {query.isLoading && (
        <nldd-container padding-block="24">
          <LoadingSpinner />
        </nldd-container>
      )}
      {query.isError && (
        <nldd-inline-dialog
          variant="alert"
          size="md"
          text="De kanalen zijn niet op te halen."
        />
      )}
      {query.data && query.data.length === 0 && (
        <nldd-inline-dialog
          text={
            scope.type === 'initiatief'
              ? 'Nog geen kanalen gekoppeld.'
              : 'Nog geen kanaal gekoppeld.'
          }
          supporting-text={LEEG_UITLEG[scope.type]}
        />
      )}
      {query.data && query.data.length > 0 && (
        <nldd-list type="list" appearance="box-tinted" accessible-label="Gekoppelde kanalen">
          {query.data.map((link) => (
            <ChannelRow
              key={link.id}
              link={link}
              scopeType={scope.type}
              kanBeheren={kanBeheren}
              onToggleCasus={(value) =>
                updateMutation.mutate({
                  linkId: link.id,
                  data: { casus_updates_enabled: value },
                })
              }
              onToggleAutoNote={(value) =>
                updateMutation.mutate({
                  linkId: link.id,
                  data: { auto_note_enabled: value },
                })
              }
              onToggleSuggest={(value) =>
                updateMutation.mutate({
                  linkId: link.id,
                  data: { suggest_leads_enabled: value },
                })
              }
              onToggleStandup={(value) =>
                updateMutation.mutate({
                  linkId: link.id,
                  data: { standup_enabled: value },
                })
              }
              onToggleAlerts={(value) =>
                updateMutation.mutate({
                  linkId: link.id,
                  data: { parlementaire_alerts_enabled: value },
                })
              }
              onToggleNieuws={(value) =>
                updateMutation.mutate({
                  linkId: link.id,
                  data: { nieuws_alerts_enabled: value },
                })
              }
              onToggleBekendmakingen={(value) =>
                updateMutation.mutate({
                  linkId: link.id,
                  data: { bekendmakingen_alerts_enabled: value },
                })
              }
              onDelete={() => setOntkoppelen(link)}
            />
          ))}
        </nldd-list>
      )}
      {scope.type === 'initiatief' && query.data?.some((link) => link.standup_enabled) && (
        <nldd-text size="xs" color="secondary">
          <p>{STANDUP_UITLEG}</p>
        </nldd-text>
      )}
      {scope.type !== 'casus' && query.data && query.data.length > 0 && (
        <nldd-text size="xs" color="secondary">
          <p>
            Welke Kamerstukken, nieuwsberichten en bekendmakingen er komen, volgt uit de zoektermen van dit initiatief. Bekendmakingen zijn regelgeving en besluiten uit de
            Staatscourant, het Staatsblad en het Tractatenblad.
          </p>
        </nldd-text>
      )}

      <ConfirmDialog
        open={ontkoppelen !== null}
        onClose={() => setOntkoppelen(null)}
        onConfirm={() => {
          if (!ontkoppelen) return;
          deleteMutation.mutate(ontkoppelen.id, { onSettled: () => setOntkoppelen(null) });
        }}
        title="Kanaal ontkoppelen"
        confirmLabel="Ontkoppelen"
        loading={deleteMutation.isPending}
      >
        {`Bouwmeester doet niets meer met ${ontkoppelen?.channel_display_name || ontkoppelen?.channel_name || 'dit kanaal'}. De instellingen van de koppeling gaan weg, het kanaal zelf blijft bestaan.`}
      </ConfirmDialog>
    </>
  );

  const kiezer = (
    <ChannelPickerModal
      open={pickerOpen || koppelt}
      onClose={() => {
        setPickerOpen(false);
        onKoppelenKlaar?.();
      }}
      scope={scope}
    />
  );

  // Op de tab van een initiatief een eigen kaart, net als de zoektermen; in een
  // detailvenster een onderdeel tussen de andere, en alleen als er iets is.
  if (scope.type !== 'initiatief') {
    return (
      <>
        {(query.isError || !!query.data?.length) && <DetailSection title="Mattermost">{inhoud}</DetailSection>}
        {kiezer}
      </>
    );
  }
  return (
    <InstellingenBlok icon="message-rectangle-text" titel="Mattermost-kanalen" samenvatting={query.data ? (query.data.length ? `${query.data.length} gekoppeld` : 'nog geen gekoppeld') : undefined} fout={query.isError}>
      {inhoud}
      {koppelen && <nldd-container layout="row">{koppelen}</nldd-container>}
      {kiezer}
    </InstellingenBlok>
  );
}

/** Reads `checked` off an nldd-checkbox-field's `change` detail. */
function checkedValue(event: Event): boolean {
  return Boolean((event as CustomEvent<{ checked?: boolean }>).detail?.checked);
}

function ChannelRow({
  link,
  scopeType,
  kanBeheren,
  onToggleCasus,
  onToggleAutoNote,
  onToggleSuggest,
  onToggleStandup,
  onToggleAlerts,
  onToggleNieuws,
  onToggleBekendmakingen,
  onDelete,
}: {
  link: MattermostChannelLink;
  scopeType: Scope['type'];
  kanBeheren: boolean;
  onToggleCasus: (value: boolean) => void;
  onToggleAutoNote: (value: boolean) => void;
  onToggleSuggest: (value: boolean) => void;
  onToggleStandup: (value: boolean) => void;
  onToggleAlerts: (value: boolean) => void;
  onToggleNieuws: (value: boolean) => void;
  onToggleBekendmakingen: (value: boolean) => void;
  onDelete: () => void;
}) {
  const casusRef = useRef<HTMLElement>(null);
  const autoNoteRef = useRef<HTMLElement>(null);
  const suggestRef = useRef<HTMLElement>(null);
  const standupRef = useRef<HTMLElement>(null);
  const alertsRef = useRef<HTMLElement>(null);
  const nieuwsRef = useRef<HTMLElement>(null);
  const bekendmakingenRef = useRef<HTMLElement>(null);
  useNlddEvent(casusRef, 'change', (e) => onToggleCasus(checkedValue(e)));
  useNlddEvent(autoNoteRef, 'change', (e) => onToggleAutoNote(checkedValue(e)));
  useNlddEvent(suggestRef, 'change', (e) => onToggleSuggest(checkedValue(e)));
  useNlddEvent(standupRef, 'change', (e) => onToggleStandup(checkedValue(e)));
  useNlddEvent(alertsRef, 'change', (e) => onToggleAlerts(checkedValue(e)));
  useNlddEvent(nieuwsRef, 'change', (e) => onToggleNieuws(checkedValue(e)));
  useNlddEvent(bekendmakingenRef, 'change', (e) => onToggleBekendmakingen(checkedValue(e)));

  return (
    <nldd-list-item>
      <nldd-cell width="full">
        <nldd-container layout="row" width="full" gap="12" horizontal-alignment="right" vertical-alignment="top" padding-inline="4">
          <nldd-container width="full" min-width="0" gap="4">
            <nldd-container layout="row" gap="8" padding-block="6" vertical-alignment="center">
              <nldd-icon icon="tag" size="16" aria-hidden="true" />
              <nldd-text line-height="tight"><p>{link.channel_display_name}</p></nldd-text>
              {/* Zelfde reden als in de picker: zonder het team is niet te
                  zien welk van twee gelijknamige kanalen hier hangt. */}
              {link.team_name && (
                <nldd-text size="xs" color="secondary">
                  <p>{link.team_name}</p>
                </nldd-text>
              )}
              {link.disabled_at && <nldd-tag color="critical" size="sm" text="uitgeschakeld" />}
            </nldd-container>
            {/* Een casus leest niet mee, dus alleen de voortgang. De
                schakelaars hieronder horen bij een lead of initiatief. */}
            {scopeType === 'casus' ? (
              <nldd-checkbox-field
                ref={casusRef}
                label="Voortgang in dit kanaal"
                checked={orUndef(link.casus_updates_enabled)}
                disabled={orUndef(!kanBeheren)}
              />
            ) : (
            <nldd-container layout="wrap" gap="16">
              <nldd-checkbox-field
                ref={autoNoteRef}
                label="Berichten als notities"
                checked={orUndef(link.auto_note_enabled)}
              />
              <nldd-checkbox-field
                ref={suggestRef}
                label="Leads voorstellen"
                checked={orUndef(link.suggest_leads_enabled)}
              />
              {scopeType === 'initiatief' && (
                <nldd-checkbox-field
                  ref={standupRef}
                  label="Volg als stand-up"
                  checked={orUndef(link.standup_enabled)}
                />
              )}
              {/* Kamerstukken die op een zoekterm van dit initiatief matchen.
                  Standaard uit: een kanaal dat voor leads is gekoppeld hoort
                  niet ongevraagd elk kamerstuk te krijgen. De zoektermen zelf
                  staan onder "Parlementaire signalen". */}
              <nldd-checkbox-field
                ref={alertsRef}
                label="Kamerstukken"
                checked={orUndef(link.parlementaire_alerts_enabled)}
              />
              {/* Artikelen uit de vakpers op dezelfde zoektermen. Apart van
                  de kamerstukken: dat zijn andere stukken voor een ander
                  gesprek, en een kanaal dat de Kamer volgt heeft niet
                  vanzelf om nieuws gevraagd. */}
              <nldd-checkbox-field
                ref={nieuwsRef}
                label="Nieuws"
                checked={orUndef(link.nieuws_alerts_enabled)}
              />
              {/* Staatscourant, Staatsblad en Tractatenblad op dezelfde
                  zoektermen: vastgestelde regelingen en besluiten, geen
                  voorstellen. Apart aan te zetten, om dezelfde reden als
                  het nieuws. */}
              <nldd-checkbox-field
                ref={bekendmakingenRef}
                label="Bekendmakingen"
                checked={orUndef(link.bekendmakingen_alerts_enabled)}
              />
            </nldd-container>
            )}
          </nldd-container>
          {kanBeheren && (
            <NlddIconButton
              icon="trash"
              accessibleLabel="Ontkoppelen"
              variant="neutral-transparent"
              size="sm"
              onClick={onDelete}
            />
          )}
        </nldd-container>
      </nldd-cell>
    </nldd-list-item>
  );
}

function ChannelPickerModal({
  open,
  onClose,
  scope,
}: {
  open: boolean;
  onClose: () => void;
  scope: Scope;
}) {
  const [q, setQ] = useState('');
  const [standup, setStandup] = useState(false);
  const debounced = useDebounce(q, 250);
  const search = useSearchMattermostChannels(debounced);
  const createInit = useCreateInitiatiefChannelLink(
    scope.type === 'initiatief' ? scope.id : undefined,
  );
  const createLead = useCreateLeadChannelLink(
    scope.type === 'lead' ? scope.id : undefined,
  );
  const createCasus = useCreateCasusChannelLink(
    scope.type === 'casus' ? scope.id : undefined,
  );
  const createMutation =
    scope.type === 'initiatief' ? createInit : scope.type === 'lead' ? createLead : createCasus;
  // Een casus krijgt alleen een privékanaal: open kanalen laten we niet zien.
  const gevonden =
    scope.type === 'casus' ? search.data?.filter((ch) => ch.is_private) : search.data;
  const errorMsg = useMemo(() => {
    if (search.isError) {
      const err = search.error as { message?: string } | undefined;
      return err?.message ?? 'Mattermost is nu niet te bereiken.';
    }
    return null;
  }, [search.isError, search.error]);

  const handlePick = (ch: MattermostChannelSearchResult) => {
    createMutation.mutate(
      {
        channel_id: ch.channel_id,
        channel_name: ch.channel_name,
        channel_display_name: ch.channel_display_name,
        team_id: ch.team_id,
        // In een stand-up geen kaartjes in het kanaal; dat kan er later bij.
        ...(standup && { standup_enabled: true, suggest_leads_enabled: false }),
      },
      {
        onSuccess: () => {
          setQ('');
          setStandup(false);
          onClose();
        },
      },
    );
  };

  const searchRef = useRef<HTMLElement>(null);
  useNlddEvent(searchRef, 'input', (e) => setQ(eventValue(e)));
  const standupRef = useRef<HTMLElement>(null);
  useNlddEvent(standupRef, 'change', (e) => setStandup(checkedValue(e)));

  return (
    <Modal open={open} onClose={onClose} title="Kanaal koppelen">
      <nldd-container gap="12">
        <nldd-text size="xs" color="secondary">
          <p>
            {LEEG_UITLEG[scope.type]} Zoek een kanaal waar de bot van Bouwmeester in zit. Staat het er niet bij? Voeg de bot dan eerst toe in Mattermost.
            {scope.type === 'casus' &&
              ' Alleen privékanalen: de voortgang van een casus gaat niet naar een open kanaal.'}
          </p>
        </nldd-text>
        <nldd-text-field
          ref={searchRef}
          value={q}
          placeholder="Zoek op kanaalnaam"
          keyboard="search"
          accessible-label="Zoek op kanaalnaam"
        />
        {scope.type === 'initiatief' && (
          <nldd-container gap="4">
            <nldd-checkbox-field
              ref={standupRef}
              label="Volg als stand-up"
              checked={orUndef(standup)}
            />
            {standup && (
              <nldd-text size="xs" color="secondary">
                <p>{STANDUP_UITLEG}</p>
              </nldd-text>
            )}
          </nldd-container>
        )}
        {errorMsg && <nldd-inline-dialog variant="alert" text={errorMsg} />}
        {search.isLoading && (
          <nldd-container padding-block="16">
            <LoadingSpinner />
          </nldd-container>
        )}
        {gevonden && gevonden.length === 0 && debounced.length >= 2 && (
          <nldd-inline-dialog text={`Geen kanalen gevonden voor "${debounced}".`} />
        )}
        {gevonden && gevonden.length > 0 && (
          <nldd-list
            type="list"
            appearance="box-tinted"
            height="288px"
            accessible-label="Gevonden kanalen"
          >
            {gevonden.map((ch) => (
              <ChannelSearchRow
                key={ch.channel_id}
                channel={ch}
                pending={createMutation.isPending}
                onPick={() => handlePick(ch)}
              />
            ))}
          </nldd-list>
        )}
        {createMutation.isError && (
          <nldd-inline-dialog
            variant="alert"
            text="Koppelen is niet gelukt"
            supporting-text={
              (createMutation.error as { message?: string } | undefined)?.message ?? 'Probeer het opnieuw.'
            }
          />
        )}
        <nldd-container layout="row" horizontal-alignment="right" padding-top="8">
          <nldd-link
            href="https://docs.mattermost.com/welcome/managing-members.html"
            target="_blank"
            size="xs"
            end-icon="external-link"
            text="Zo voeg je de bot toe"
          />
        </nldd-container>
      </nldd-container>
    </Modal>
  );
}

function ChannelSearchRow({
  channel,
  pending,
  onPick,
}: {
  channel: MattermostChannelSearchResult;
  pending: boolean;
  onPick: () => void;
}) {
  return (
    <nldd-list-item>
      {/* Het team erbij, want twee kanalen in verschillende teams mogen
          dezelfde naam dragen. Zonder die regel toont de lijst twee
          identieke rijen met een koppel-knop en is kiezen gokken. */}
      <nldd-text-cell
        text={channel.channel_display_name}
        supporting-text={
          channel.team_name
            ? `${channel.channel_name} · ${channel.team_name}`
            : channel.channel_name
        }
        width="full"
      />
      <nldd-spacer-cell size="8" />
      <nldd-cell>
        <NlddButton size="sm" variant="primary" startIcon="link" onClick={onPick} disabled={pending} text="Koppel" />
      </nldd-cell>
    </nldd-list-item>
  );
}
