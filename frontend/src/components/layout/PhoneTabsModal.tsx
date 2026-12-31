import { useState } from 'react';
import { Modal } from '@/components/common/Modal';
import { Select } from '@/components/common/Select';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePhoneNavStore } from '@/store/phoneNav';
import { pickTabs, replaceTab, usePhoneTabs } from './phoneTabs';

const SLOTS = ['Tweede tab', 'Derde tab', 'Vierde tab'];

/** Choosing the three tabs between Inbox and Meer. */
export function PhoneTabsModal({ onClose }: { onClose: () => void }) {
  const { own, choices } = usePhoneTabs();
  const { currentPersonId } = useCurrentPerson();
  const setTabs = usePhoneNavStore((s) => s.setTabs);
  const [draft, setDraft] = useState(() => own.map((item) => item.to));
  const standard = pickTabs(choices).map((item) => item.to);
  const isStandard = draft.join() === standard.join();

  const save = () => {
    // The standard set is not stored, so it follows along when it changes.
    if (currentPersonId) setTabs(currentPersonId, isStandard ? null : draft);
    onClose();
  };

  return (
    <Modal form open onClose={onClose} title="Tabs aanpassen" footer={<NlddButton text="Bewaar" variant="primary" onClick={save} />}>
      <nldd-container gap="16">
        <nldd-text size="sm" color="secondary">
          <p>Inbox en Meer staan vast. De drie tabs ertussen kies je zelf, voor dit toestel.</p>
        </nldd-text>
        {draft.map((to, slot) => (
          <Select
            key={SLOTS[slot]}
            compact
            label={SLOTS[slot]}
            value={to}
            options={choices.map((item) => ({ value: item.to, label: item.label }))}
            onChange={(e) => setDraft(replaceTab(draft, slot, e.target.value))}
          />
        ))}
        {!isStandard && (
          <NlddButton variant="neutral-transparent" size="sm" text="Standaard herstellen" onClick={() => setDraft(standard)} />
        )}
      </nldd-container>
    </Modal>
  );
}
