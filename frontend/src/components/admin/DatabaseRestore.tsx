import { useCallback, useRef, useState } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { FileUpload } from '@/components/common/FileUpload';
import { NlddButton } from '@/components/nldd/NlddButton';
import { eventValue, orUndef, useNlddEvent, useNlddValue } from '@/components/nldd/events';
import { importDatabase, resetDatabase } from '@/api/import-export';
import type { DatabaseResetResult, DatabaseRestoreResult } from '@/types';

/** What one action does, above its control. */
function SectionHeader({ title, description }: { title: string; description: string }) {
  return (
    <nldd-container gap="2">
      <nldd-title size="display-6"><h3>{title}</h3></nldd-title>
      <nldd-text size="sm" color="secondary"><p>{description}</p></nldd-text>
    </nldd-container>
  );
}

/** Put a backup back, or wipe everything. Both can create and take away rights, so only for a super admin. */
export function DatabaseRestore() {
  const { showError, showSuccess } = useToast();
  const [importing, setImporting] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [restoreResult, setRestoreResult] = useState<DatabaseRestoreResult | null>(null);
  const [confirmImport, setConfirmImport] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [showResetInput, setShowResetInput] = useState(false);
  const [resetResult, setResetResult] = useState<DatabaseResetResult | null>(null);
  const resetFieldRef = useRef<HTMLElement>(null);

  useNlddEvent(resetFieldRef, 'input', useCallback((e: Event) => setResetConfirmText(eventValue(e)), []));
  useNlddValue(resetFieldRef, resetConfirmText);

  const handleFileSelect = (file: File) => {
    setSelectedFile(file);
    setRestoreResult(null);
    setConfirmImport(false);
  };

  const handleImport = async () => {
    if (!selectedFile) return;

    if (!confirmImport) {
      setConfirmImport(true);
      return;
    }

    setImporting(true);
    setRestoreResult(null);
    try {
      const result = await importDatabase(selectedFile);
      setRestoreResult(result);
      if (result.success) {
        showSuccess(result.message);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Terugzetten is niet gelukt';
      showError(msg);
    } finally {
      setImporting(false);
      setConfirmImport(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    setResetResult(null);
    try {
      const result = await resetDatabase(resetConfirmText);
      setResetResult(result);
      if (result.success) {
        showSuccess(result.message);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Wissen is niet gelukt';
      showError(msg);
    } finally {
      setResetting(false);
      setResetConfirmText('');
      setShowResetInput(false);
    }
  };

  return (
    <nldd-container gap="24">
      <nldd-container gap="12">
        <SectionHeader title="Back-up terugzetten" description="Alles wat er nu in staat, wordt vervangen door de back-up." />

        <FileUpload
          // The field compares the last extension only: '.tar.gz' would refuse a dropped backup.
          accept=".gz,.age"
          onFileSelect={handleFileSelect}
          disabled={importing}
          label="Sleep een back-up hierheen of klik om er een te kiezen"
        />

        {selectedFile && (
          <nldd-container gap="12">
            <nldd-banner
              variant={confirmImport ? 'critical' : 'warning'}
              text={
                confirmImport
                  ? 'Dit vervangt alles wat er nu in staat. Dit kan niet terug.'
                  : 'Terugzetten vervangt alles wat er nu in staat'
              }
              supporting-text="Maak eerst zelf een back-up. Terugzetten duurt soms een paar minuten, en zo lang kan niemand in Bouwmeester."
            />

            {/* Bij de bevestiging staat annuleren vóór de onomkeerbare
                actie: daar gaat de gebruiker op autopilot naartoe, en dat
                hoort de veilige uitweg te zijn. */}
            <nldd-container layout="wrap" gap="8">
              {confirmImport && (
                <NlddButton
                  text="Annuleer"
                  variant="primary"
                  onClick={() => setConfirmImport(false)}
                />
              )}
              <NlddButton
                text={importing ? 'Bezig met terugzetten...' : confirmImport ? 'Ja, vervang alles' : 'Back-up terugzetten'}
                startIcon="upload"
                variant={confirmImport ? 'destructive' : 'primary'}
                onClick={handleImport}
                disabled={importing}
                loading={importing}
              />
            </nldd-container>
          </nldd-container>
        )}

        {restoreResult && (
          <nldd-banner
            variant={restoreResult.success ? 'success' : 'critical'}
            text={restoreResult.message}
            supporting-text={
              `${restoreResult.tables_restored} tabellen hersteld` +
              (restoreResult.migrations_applied > 0
                ? ` · ${restoreResult.migrations_applied} migraties toegepast`
                : '') +
              ` · versie ${restoreResult.alembic_revision_to}`
            }
          />
        )}
      </nldd-container>

      <nldd-divider />

      <nldd-container gap="12">
        <SectionHeader title="Alles wissen" description="Maak Bouwmeester leeg en begin opnieuw. Dit kan niet terug." />

        {!showResetInput ? (
          <NlddButton
            text="Alles wissen"
            startIcon="delete"
            variant="destructive"
            onClick={() => setShowResetInput(true)}
          />
        ) : (
          <nldd-container gap="12">
            <nldd-banner
              variant="critical"
              text="Dit wist alles, behalve de toegangslijst en wie er is ingelogd"
              supporting-text="Beleid, organisatie, personen en taken verdwijnen. De accounts van beheerders worden opnieuw aangemaakt. Zolang het wissen duurt, kan niemand in Bouwmeester."
            />

            <nldd-form-field label="Type RESET om te bevestigen">
              <nldd-text-field
                ref={resetFieldRef}
                placeholder="RESET"
                disabled={orUndef(resetting)}
                width="240px"
              />
            </nldd-form-field>

            {/* Annuleer eerst en als primary: dat is de veilige uitweg. */}
            <nldd-container layout="wrap" gap="8">
              <NlddButton
                text="Annuleer"
                variant="primary"
                disabled={resetting}
                onClick={() => {
                  setShowResetInput(false);
                  setResetConfirmText('');
                }}
              />
              <NlddButton
                text={resetting ? 'Bezig met wissen...' : 'Ja, wis alles'}
                startIcon="delete"
                variant="destructive"
                onClick={handleReset}
                disabled={resetting || resetConfirmText !== 'RESET'}
                loading={resetting}
              />
            </nldd-container>
          </nldd-container>
        )}

        {resetResult && (
          <nldd-banner
            variant={resetResult.success ? 'success' : 'critical'}
            text={resetResult.message}
            supporting-text={
              `${resetResult.tables_cleared} tabellen gewist` +
              (resetResult.admin_persons_created > 0
                ? ` · ${resetResult.admin_persons_created} beheerders opnieuw aangemaakt`
                : '')
            }
          />
        )}
      </nldd-container>
    </nldd-container>
  );
}
