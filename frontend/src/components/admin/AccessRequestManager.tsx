import { useRef, useState } from 'react';
import { useAccessRequests, useReviewAccessRequest } from '@/hooks/useAdmin';
import { useFormCheck } from '@/hooks/useFormCheck';
import { usePermissions } from '@/hooks/usePermissions';
import { NlddButton } from '@/components/nldd/NlddButton';
import { eventValue, orUndef, useNlddEvent, useNlddValue } from '@/components/nldd/events';
import { LoadError } from '@/components/common/LoadError';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';
import type { PossibleProfile } from '@/types';
import { formatDateShort, formatDateTimeShort } from '@/utils/dates';

const STATUS_LABEL: Record<string, string> = {
  pending: 'In afwachting',
  approved: 'Goedgekeurd',
  denied: 'Afgewezen',
};

type AccessRequest = NonNullable<ReturnType<typeof useAccessRequests>['data']>[number];

const NIEUW = 'nieuw';

/** Which existing profile gets this login; the admin has to choose. */
function ProfileChoice({
  profielen,
  value,
  onChange,
  error,
}: {
  profielen: PossibleProfile[];
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'change', (e) => onChange(eventValue(e)));

  return (
    <nldd-form-field label="Welk profiel hoort bij deze persoon?">
      <nldd-text slot="help-text"><p>Vraag het na bij de persoon zelf. Wie hier een profiel krijgt, ziet en doet alles wat daarbij hoort. De oude login werkt daarna niet meer.</p></nldd-text>
      {error && <nldd-text size="sm" color="critical" role="alert"><p>{error}</p></nldd-text>}
      <nldd-radio-button-group ref={ref} name="profiel" invalid={orUndef(!!error)}>
        {profielen.map((p) => (
          <nldd-radio-button-field
            key={p.id}
            value={p.id}
            label={[
              `**${p.naam}**`,
              p.functie,
              ...p.eenheden,
              p.email,
              p.last_seen_at ? `laatst gezien ${formatDateTimeShort(p.last_seen_at)}` : 'nooit ingelogd',
            ]
              .filter(Boolean)
              .join(', ')}
            checked={orUndef(value === p.id)}
          />
        ))}
        <nldd-radio-button-field
          value={NIEUW}
          label="Geen van deze, begin met een nieuw profiel"
          checked={orUndef(value === NIEUW)}
        />
      </nldd-radio-button-group>
    </nldd-form-field>
  );
}

/** One request with everything known about it, and the decision on it. */
function AccessRequestSheet({ request, onClose }: { request: AccessRequest | null; onClose: () => void }) {
  const reviewRequest = useReviewAccessRequest();
  const [denyReason, setDenyReason] = useState('');
  const reasonRef = useRef<HTMLElement>(null);
  useNlddEvent(reasonRef, 'input', (e) => setDenyReason(eventValue(e)));
  useNlddValue(reasonRef, denyReason);

  const { isSuperAdmin } = usePermissions();
  const [profiel, setProfiel] = useState('');
  const profielen = request?.mogelijke_profielen ?? [];
  const mag = isSuperAdmin || !request?.alleen_systeembeheerder;
  const { errors, check } = useFormCheck({
    profiel: profielen.length > 0 && !profiel && 'Er moet een profiel gekozen zijn.',
  });

  const close = () => {
    setDenyReason('');
    setProfiel('');
    onClose();
  };
  const pending = request?.status === 'pending';

  return (
    <Modal
      open={!!request}
      onClose={close}
      title={request?.naam ?? 'Toegangsverzoek'}
      placement="right"
      size="sm"
      footer={
        pending ? (
          <>
            <NlddButton
              text="Afwijzen"
              variant="destructive"
              disabled={reviewRequest.isPending}
              onClick={() =>
                reviewRequest.mutate(
                  { id: request.id, action: 'deny', deny_reason: denyReason.trim() || undefined },
                  { onSuccess: close },
                )
              }
            />
            <NlddButton
              text="Goedkeuren"
              disabled={reviewRequest.isPending || !mag}
              onClick={() => {
                if (!check()) return;
                reviewRequest.mutate(
                  {
                    id: request.id,
                    action: 'approve',
                    ...(profiel && profiel !== NIEUW ? { koppel_person_id: profiel } : {}),
                  },
                  { onSuccess: close },
                );
              }}
            />
          </>
        ) : undefined
      }
    >
      {request && (
        <nldd-container gap="24">
          <DetailMetadataGrid
            items={[
              { label: 'E-mailadres', value: request.email, span: 2 },
              { label: 'Eerder gebruikt adres', value: request.oude_email, span: 2 },
              { label: 'Aangevraagd', value: formatDateTimeShort(request.requested_at) },
              { label: 'Status', value: STATUS_LABEL[request.status] ?? request.status },
              { label: 'Reden van afwijzing', value: request.deny_reason, span: 2 },
            ]}
          />
          {pending && !mag && (
            <nldd-banner
              variant="warning"
              size="sm"
              text="Alleen een systeembeheerder kan dit goedkeuren."
              supporting-text="Deze persoon heeft misschien al een profiel."
            />
          )}
          {pending && request.houdt_profiel && (
            <nldd-banner
              variant="accent"
              size="sm"
              text="Deze login heeft al een profiel."
              supporting-text="Alleen het adres is nieuw. Na goedkeuren houdt deze persoon het eigen profiel."
            />
          )}
          {pending && isSuperAdmin && request.oude_email && !request.houdt_profiel && profielen.length === 0 && (
            <nldd-banner
              variant="warning"
              size="sm"
              text="Geen profiel gevonden met het oude adres."
              supporting-text="Na goedkeuren begint deze persoon met een nieuw profiel."
            />
          )}
          {pending && profielen.length > 0 && (
            <ProfileChoice profielen={profielen} value={profiel} onChange={setProfiel} error={errors.profiel} />
          )}
          {pending && (
            <nldd-form-field label="Reden bij afwijzen" optional>
              <nldd-text-field ref={reasonRef} />
            </nldd-form-field>
          )}
        </nldd-container>
      )}
    </Modal>
  );
}

/** Who asked for access and waits for an answer. */
export function AccessRequestManager() {
  const { data: requests, isLoading, isLoadingError, refetch } = useAccessRequests('pending');
  const reviewRequest = useReviewAccessRequest();
  const [opened, setOpened] = useState<AccessRequest | null>(null);

  if (isLoading) {
    return <LoadingSpinner padding="32" />;
  }
  if (isLoadingError) return <LoadError what="De verzoeken" onRetry={refetch} />;

  return (
    <nldd-container gap="16">
      {!requests?.length ? (
        <EmptyState icon="inbox" title="Geen openstaande verzoeken" />
      ) : (
        <Lijst rijen={requests} label="Toegangsverzoeken" wat="verzoeken">
          {(req) => (
            <LijstRij
              key={req.id}
              titel={req.naam}
              feiten={[req.email]}
              datum={{ tekst: formatDateShort(req.requested_at) }}
              onOpen={() => setOpened(req)}
              knop={{
                tekst: 'Goedkeuren',
                icon: 'check-mark',
                // Who may have a profile already needs a choice first.
                onClick: () =>
                  req.alleen_systeembeheerder ? setOpened(req) : reviewRequest.mutate({ id: req.id, action: 'approve' }),
                disabled: reviewRequest.isPending,
              }}
              acties={[{ text: 'Afwijzen', icon: 'close', onSelect: () => setOpened(req) }]}
            />
          )}
        </Lijst>
      )}

      <AccessRequestSheet request={opened} onClose={() => setOpened(null)} />
    </nldd-container>
  );
}

/** The requests that were answered before, with the reason of a refusal. */
export function AccessRequestHistory() {
  const { data, isLoading, isLoadingError, refetch } = useAccessRequests();
  if (isLoading) return <LoadingSpinner padding="32" />;
  if (isLoadingError || !data) return <LoadError what="De verzoeken" onRetry={refetch} />;
  const handled = data.filter((req) => req.status !== 'pending');
  if (handled.length === 0) return <EmptyState icon="inbox" title="Nog geen eerdere verzoeken" />;
  return (
    <Lijst rijen={handled} label="Eerdere verzoeken" wat="verzoeken">
      {(req) => (
        <LijstRij
          key={req.id}
          titel={req.naam}
          feiten={[req.email, req.deny_reason]}
          status={{ tekst: STATUS_LABEL[req.status] ?? req.status, kleur: req.status === 'approved' ? 'groen' : 'rood' }}
          datum={{ tekst: formatDateShort(req.requested_at) }}
        />
      )}
    </Lijst>
  );
}
