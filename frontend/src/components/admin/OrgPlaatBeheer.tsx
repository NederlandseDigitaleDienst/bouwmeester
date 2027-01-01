import { useState } from 'react';
import { errorDetail } from '@/api/client';
import { Input } from '@/components/common/Input';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useNieuweOrgplaat, useOrgplaten } from '@/hooks/useOrgplaten';
import { OrgPlaatImport } from './OrgPlaatImport';
import { OrgPlaatToegang } from './OrgPlaatToegang';
import { OrgPlaatKoppelen } from './OrgPlaatKoppelen';
import { useFormCheck } from '@/hooks/useFormCheck';

/** Upload plates, start a new dated plate and link the names on them. */
export function OrgPlaatBeheer() {
  const { data: orgplaten, isLoading } = useOrgplaten();
  const heeftPlaten = (orgplaten?.platen.length ?? 0) > 0;
  const nieuw = useNieuweOrgplaat();
  const [plaat, setPlaat] = useState({ slug: '', peildatum: '', nav: '', titel: '' });
  const [nieuwFout, setNieuwFout] = useState('');
  const [nieuwKlaar, setNieuwKlaar] = useState('');

  const { errors, check } = useFormCheck({
    peildatum: !plaat.peildatum && 'Een peildatum moet ingevuld zijn.',
    slug: !plaat.slug && 'Een korte naam moet ingevuld zijn.',
    nav: !plaat.nav && 'Een naam voor de navigatie moet ingevuld zijn.',
    titel: !plaat.titel && 'Een titel moet ingevuld zijn.',
  });

  const maakNieuw = async () => {
    if (!check()) return;
    setNieuwFout('');
    setNieuwKlaar('');
    try {
      await nieuw.mutateAsync(plaat);
      setNieuwKlaar(`Plaat ${plaat.slug} staat klaar. De vorige is nu bevroren.`);
      setPlaat({ slug: '', peildatum: '', nav: '', titel: '' });
    } catch (e) {
      setNieuwFout(errorDetail(e) || 'Aanmaken is niet gelukt.');
    }
  };

  if (isLoading) return null;

  return (
    <nldd-container gap="24">
      <OrgPlaatToegang />
      <OrgPlaatImport platen={orgplaten?.platen ?? []} />

      <OrgPlaatKoppelen />

      {heeftPlaten && (
        <nldd-card>
          <nldd-container gap="12" padding="24" sm-padding="16">
            <nldd-title size="display-5"><h3>Nieuwe gedateerde plaat</h3></nldd-title>
            <nldd-text size="sm" color="secondary">
              <p>Kopieert de nieuwste plaat. Die wordt daarna bevroren.</p>
            </nldd-text>
            <nldd-container layout="grid" column-count={1} sm-column-count={2} gap="12">
              <Input label="Peildatum" type="date" value={plaat.peildatum} onChange={(e) => setPlaat((p) => ({ ...p, peildatum: e.target.value }))} required error={errors.peildatum} />
              <Input label="Korte naam in de URL" placeholder="bijv. 2027-01-15" value={plaat.slug} onChange={(e) => setPlaat((p) => ({ ...p, slug: e.target.value.toLowerCase() }))} required error={errors.slug} />
              <Input label="Naam in de navigatie" placeholder="bijv. 15 jan 2027" value={plaat.nav} onChange={(e) => setPlaat((p) => ({ ...p, nav: e.target.value }))} required error={errors.nav} />
              <Input label="Titel" value={plaat.titel} onChange={(e) => setPlaat((p) => ({ ...p, titel: e.target.value }))} required error={errors.titel} />
            </nldd-container>
            <nldd-container layout="row">
              <NlddButton
                text="Plaat maken"
                variant="primary"
                size="sm"
                loading={nieuw.isPending}
                onClick={maakNieuw}
              />
            </nldd-container>
            {nieuwFout && <nldd-banner variant="critical" size="sm" text={nieuwFout} />}
            {nieuwKlaar && <nldd-banner variant="success" size="sm" text={nieuwKlaar} />}
          </nldd-container>
        </nldd-card>
      )}
    </nldd-container>
  );
}
