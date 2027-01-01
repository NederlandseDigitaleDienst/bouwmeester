import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { NlddButton } from '@/components/nldd/NlddButton';
import { LeadIntakeDialog } from '@/components/leads/LeadIntakeDialog';
import { useParseLeadIntake } from '@/hooks/useLeads';
import { useToast } from '@/contexts/ToastContext';
import { usePermissions } from '@/hooks/usePermissions';
import type { LeadParseResult } from '@/types';
import { INITIATIEVEN_PATH } from '@/utils/initiatiefRoutes';

interface SharedData {
  title: string;
  text: string;
  files: File[];
  previews: string[];
}

function sharedText(data: SharedData): string {
  return [data.title, data.text].filter(Boolean).join('\n');
}

const NOTHING_FOUND: LeadParseResult = {
  title: null,
  organization: null,
  description: null,
  contact_name: null,
  contact_email: null,
  contact_phone: null,
  original_date: null,
  suggested_tags: [],
  addressed_to: null,
};

async function readSharedData(): Promise<SharedData | null> {
  try {
    const cache = await caches.open('share-target-cache');

    const metaResp = await cache.match('/_share-meta');
    if (!metaResp) return null;
    const meta = await metaResp.json();

    const files: File[] = [];
    const previews: string[] = [];

    for (let i = 0; i < meta.fileCount; i++) {
      const fileResp = await cache.match(`/_share-file-${i}`);
      if (!fileResp) continue;
      const blob = await fileResp.blob();
      const filename = decodeURIComponent(fileResp.headers.get('X-Filename') ?? '') || `shared-${i}.jpg`;
      const contentType = fileResp.headers.get('Content-Type') || 'image/jpeg';
      files.push(new File([blob], filename, { type: contentType }));
      previews.push(URL.createObjectURL(blob));
    }

    // Clean up cache
    await cache.delete('/_share-meta');
    for (let i = 0; i < meta.fileCount; i++) {
      await cache.delete(`/_share-file-${i}`);
    }

    return {
      title: meta.title || '',
      text: meta.text || '',
      files,
      previews,
    };
  } catch {
    return null;
  }
}

export function ShareTargetPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const received = searchParams.get('received') === '1';

  const [sharedData, setSharedData] = useState<SharedData | null>(null);
  const [parseResult, setParseResult] = useState<LeadParseResult | null>(null);
  const [showDialog, setShowDialog] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { showError } = useToast();
  const parseMutation = useParseLeadIntake();
  const { hasPermission } = usePermissions();
  const canCreateLeads = hasPermission('lead:read');

  // Read shared data from cache on mount
  useEffect(() => {
    if (!received || !canCreateLeads) return;
    readSharedData().then((data) => {
      if (data && (data.files.length > 0 || data.title || data.text)) {
        setSharedData(data);
      } else {
        setError('Er is niets ontvangen. Deel het opnieuw.');
      }
    });
  }, [received, canCreateLeads]);

  // Auto-parse when shared data arrives
  useEffect(() => {
    if (!sharedData || parsing || parseResult) return;

    setParsing(true);
    const rawText = sharedText(sharedData) || undefined;

    parseMutation.mutateAsync({ rawText, files: sharedData.files })
      .then((result) => {
        setParseResult(result);
        setShowDialog(true);
        setParsing(false);
      })
      .catch(() => {
        // What was shared is gone from the phone's menu: keep it, to fill in by hand.
        showError('Analyseren is niet gelukt. Vul de lead zelf in; wat je deelde gaat mee.');
        setParseResult({ ...NOTHING_FOUND, description: rawText?.slice(0, 200) ?? null });
        setShowDialog(true);
        setParsing(false);
      });
  }, [sharedData]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDialogClose = () => {
    setShowDialog(false);
    // Clean up blob URLs
    sharedData?.previews.forEach(URL.revokeObjectURL);
    navigate(INITIATIEVEN_PATH);
  };

  // No lead permission — show access denied
  if (received && !canCreateLeads) {
    return (
      <nldd-simple-section width="400px" horizontal-alignment="center" padding-block="80">
        <nldd-inline-dialog
          icon="lock-closed"
          icon-color="warning"
          text="Je mag geen leads aanmaken"
          supporting-text="Vraag een beheerder om dat recht."
        >
          <NlddButton
            slot="actions"
            text="Naar startpagina"
            variant="secondary"
            onClick={() => navigate('/')}
          />
        </nldd-inline-dialog>
      </nldd-simple-section>
    );
  }

  // Not a share — show instructions
  if (!received) {
    return (
      <nldd-simple-section width="400px" horizontal-alignment="center" padding-block="80">
        <nldd-inline-dialog
          icon="share"
          icon-color="accent"
          text="Deel naar Bouwmeester"
          supporting-text="Kies op een Android-telefoon bij een foto, appje of e-mail Delen en dan Bouwmeester. Er staat dan een nieuwe lead voor je klaar, al ingevuld. Op een iPhone kan dit niet; voeg daar een schermafbeelding toe bij Nieuwe lead."
        >
          <nldd-text size="xs" color="secondary" horizontal-alignment="center">
            <p>Zet Bouwmeester eerst op je telefoon met &quot;Toevoegen aan startscherm&quot;.</p>
          </nldd-text>
          <NlddButton
            slot="actions"
            text="Naar leads"
            variant="secondary"
            onClick={() => navigate(INITIATIEVEN_PATH)}
          />
        </nldd-inline-dialog>
      </nldd-simple-section>
    );
  }

  // Error state
  if (error) {
    return (
      <nldd-simple-section width="400px" horizontal-alignment="center" padding-block="80">
        <nldd-inline-dialog variant="alert" text="Dat ging niet goed" supporting-text={error}>
          <NlddButton
            slot="actions"
            text="Naar leads"
            variant="secondary"
            onClick={() => navigate(INITIATIEVEN_PATH)}
          />
        </nldd-inline-dialog>
      </nldd-simple-section>
    );
  }

  // Parsing state — show preview + spinner
  return (
    <>
      <nldd-simple-section width="400px" horizontal-alignment="center" padding-block="48">
        <nldd-container gap="32" horizontal-alignment="center">
          {/* Image previews */}
          {sharedData && sharedData.previews.length > 0 && (
            <nldd-container layout="row" gap="12" horizontal-alignment="center">
              {sharedData.previews.map((src, i) => (
                <nldd-card key={i}>
                  <nldd-image
                    src={src}
                    alt={`Gedeelde afbeelding ${i + 1}`}
                    width="128"
                    height={128}
                    object-fit="cover"
                  />
                </nldd-card>
              ))}
            </nldd-container>
          )}

          {/* Status */}
          {parsing && (
            <nldd-inline-dialog
              variant="loading"
              text="Bezig met lezen wat je deelde..."
              supporting-text="Bouwmeester zoekt de organisatie en de contactgegevens erin op"
            />
          )}

          {!parsing && !sharedData && !error && (
            <nldd-inline-dialog variant="loading" text="Ophalen wat je deelde..." />
          )}
        </nldd-container>
      </nldd-simple-section>

      {/* Lead creation dialog with parsed data */}
      <LeadIntakeDialog
        open={showDialog}
        onClose={handleDialogClose}
        sharedParseResult={parseResult ?? undefined}
        sharedFiles={sharedData?.files}
        sharedText={sharedData ? sharedText(sharedData) : undefined}
      />
    </>
  );
}
