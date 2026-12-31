/**
 * Registers `nldd-rich-text-editor`, apart from the rest in register.ts: it
 * brings CodeMirror, 600 kB that no screen needs before someone writes. The
 * element keeps the properties it was given before it was registered.
 */
export const loadRichTextEditor = () => import('@nldd/design-system/rich-text-editor');
