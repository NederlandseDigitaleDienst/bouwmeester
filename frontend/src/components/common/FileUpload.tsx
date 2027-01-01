import { useRef } from 'react';
import { useNlddEvent, orUndef } from '@/components/nldd/events';

interface FileUploadProps {
  accept?: string;
  onFileSelect?: (file: File) => void;
  /** For several files at once; called with every chosen file. */
  onFilesSelect?: (files: File[]) => void;
  /** The chosen file was taken out of the field again. */
  onClear?: () => void;
  disabled?: boolean;
  label?: string;
}

/**
 * `nldd-file-field` with a callback for the chosen file and the formats it takes.
 *
 * The field takes a dropped file itself and reports it with the same `change`
 * as a picked one. No drop target around it: the file would arrive twice.
 */
export function FileUpload({
  accept = '.csv',
  onFileSelect,
  onFilesSelect,
  onClear,
  disabled = false,
  label = 'Sleep een bestand hierheen of klik om te uploaden',
}: FileUploadProps) {
  const fieldRef = useRef<HTMLElement>(null);

  useNlddEvent(fieldRef, 'change', (e) => {
    const files = Array.from((e as CustomEvent<{ files: File[] }>).detail?.files ?? []);
    onFilesSelect?.(files);
    if (files[0]) onFileSelect?.(files[0]);
    else onClear?.();
  });

  return (
    <nldd-container gap="8">
      <nldd-file-field
        ref={fieldRef}
        accept={accept}
        multiple={orUndef(!!onFilesSelect)}
        accessible-label={label}
        disabled={orUndef(disabled)}
      />
      <nldd-text size="xs" color="secondary">
        <p>Ondersteunde formaten: {accept.split(',').join(', ')}</p>
      </nldd-text>
    </nldd-container>
  );
}
