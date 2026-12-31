import { NlddButton } from '@/components/nldd/NlddButton';

interface FormModalFooterProps {
  onSubmit: () => void;
  submitLabel: string;
  isLoading: boolean;
  disabled?: boolean;
}

/**
 * One action under a form. The way out is in the title bar, away from it, so a
 * misclick does not cost what was entered: `dismissText="Annuleren"` on the Modal.
 */
export function FormModalFooter({ onSubmit, submitLabel, isLoading, disabled = false }: FormModalFooterProps) {
  return <NlddButton onClick={onSubmit} loading={isLoading} disabled={disabled} text={submitLabel} />;
}
