import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Modal } from '@/components/common/Modal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useNlddEvent } from '@/components/nldd/events';
import { useDismissOnboardingFeature } from '@/hooks/useOnboarding';
import { useMijnSmoelenboek } from '@/hooks/useSmoelenboek';
import { NaamEnFotoSection } from './NaamEnFotoSection';

/** The one reminder for who has no photo. Closing it is for good. */
export function FotoHerinnering() {
  const { data: mijn } = useMijnSmoelenboek();
  const queryClient = useQueryClient();
  const dismiss = useDismissOnboardingFeature();
  const [open, setOpen] = useState(false);
  const bannerRef = useRef<HTMLElement>(null);
  useNlddEvent(bannerRef, 'dismiss', () =>
    dismiss.mutate(
      { featureKey: 'foto_herinnering', permanent: true },
      { onSettled: () => queryClient.invalidateQueries({ queryKey: ['smoelenboek', 'mijn'] }) },
    ),
  );

  return (
    <>
      {mijn?.foto_herinnering && (
        <nldd-banner
          ref={bannerRef}
          variant="accent"
          icon="person-text-rectangle"
          text="Je staat hier nog zonder foto"
          supporting-text="Met een foto herkennen collega's je sneller. Het hoeft niet: sluit je dit bericht, dan vragen we het niet meer."
          dismissible
        >
          <NlddButton slot="actions" variant="primary" size="sm" text="Foto toevoegen" onClick={() => setOpen(true)} />
        </nldd-banner>
      )}
      {/* Outside the banner, which goes away as soon as the photo is there. */}
      <Modal open={open} onClose={() => setOpen(false)} title="Naam en foto">
        {open && <NaamEnFotoSection frame={false} />}
      </Modal>
    </>
  );
}
