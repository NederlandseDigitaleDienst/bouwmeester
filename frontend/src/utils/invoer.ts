/**
 * What is wrong with the form of a value, for `useFormCheck`: a form with
 * `noValidate` no longer gets this from the browser. Empty when it is fine,
 * and an empty value is fine: whether a field must be filled in is up to the form.
 */
export function emailFout(waarde: string): string {
  const w = waarde.trim();
  return !w || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(w) ? '' : 'Een e-mailadres moet de vorm naam@voorbeeld.nl hebben.';
}

export function urlFout(waarde: string): string {
  const w = waarde.trim();
  if (!w) return '';
  try {
    new URL(w);
    return '';
  } catch {
    return 'Een webadres moet met https:// beginnen.';
  }
}

export function bedragFout(waarde: string, naam: string): string {
  if (!waarde) return '';
  if (Number(waarde) < 0) return `${naam} mag niet negatief zijn.`;
  return /[.,]\d{3,}$/.test(waarde) ? `${naam} mag hoogstens twee cijfers achter de komma hebben.` : '';
}
