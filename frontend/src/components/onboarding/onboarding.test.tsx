import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from '@testing-library/react';
import { clickNldd, getByNlddLabel, renderWithProviders } from '@/test/utils';
import { apiGet, apiPost } from '@/api/client';
import { useAuth } from '@/contexts/AuthContext';
import { ToastProvider } from '@/contexts/ToastContext';
import { ProfileStep } from './ProfileStep';
import { OnboardingBanner } from './OnboardingBanner';
import { KloptDitStep } from './KloptDitStep';
import { AppStep } from './AppStep';
import { openSteps } from '@/hooks/useAppGeopend';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('@/components/common/CascadingOrgSelect', () => ({
  CascadingOrgSelect: ({ onChange }: { onChange: (id: string) => void }) => (
    <div>Organisatie-eenheid<button onClick={() => onChange('team-1')}>kies team</button></div>
  ),
}));
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  apiPost: vi.fn(),
  apiGet: vi.fn().mockResolvedValue([]),
}));

const refreshAuthStatus = vi.fn();
function signedIn(person: Record<string, unknown>) {
  vi.mocked(useAuth).mockReturnValue({
    oidcConfigured: true,
    refreshAuthStatus,
    person: { name: 'Persoon, A.', naam: 'A. Persoon', permissions: [], ...person },
  } as unknown as ReturnType<typeof useAuth>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiPost).mockResolvedValue({ id: 'p' });
});

describe('ProfileStep', () => {
  it('does not ask someone who has a team for one', async () => {
    signedIn({ eenheden: [{ id: 't', naam: 'Team K1', type: 'team' }], functie: 'adviseur' });
    const done = vi.fn();
    const { container } = renderWithProviders(<ProfileStep onComplete={done} />);
    expect(container.textContent).toContain('ingedeeld bij Team K1');
    expect(container.textContent).not.toContain('Organisatie-eenheid');
    clickNldd(getByNlddLabel('Bewaar profiel'));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(apiPost).toHaveBeenCalledWith('/api/auth/onboarding', { naam: 'A. Persoon', functie: 'adviseur' });
  });

  it('still requires a team from someone without one', async () => {
    signedIn({ eenheden: [], functie: 'adviseur' });
    const { container } = renderWithProviders(<ToastProvider><ProfileStep onComplete={() => {}} /></ToastProvider>);
    await waitFor(() => expect(container.textContent).toContain('Organisatie-eenheid'));
    clickNldd(getByNlddLabel('Bewaar profiel'));
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('asks who employs someone once there is a team', async () => {
    signedIn({ eenheden: [], functie: 'adviseur' });
    const { container, getByText } = renderWithProviders(<ToastProvider><ProfileStep onComplete={() => {}} /></ToastProvider>);
    const vraag = () => container.querySelector<HTMLSelectElement>('select[aria-label="In dienst bij"]');
    expect(vraag()).toBeNull();
    fireEvent.click(getByText('kies team'));
    await waitFor(() => expect(vraag()).not.toBeNull());
    // Nothing is filled in for them: the two are easily taken for one.
    clickNldd(getByNlddLabel('Bewaar profiel'));
    expect(apiPost).not.toHaveBeenCalled();
    fireEvent(vraag()!.closest('nldd-dropdown')!, new CustomEvent('change', { detail: { value: 'hier' } }));
    clickNldd(getByNlddLabel('Bewaar profiel'));
    await waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith('/api/auth/onboarding', {
        naam: 'A. Persoon', functie: 'adviseur', organisatie_eenheid_id: 'team-1', dienstverband: 'in_dienst', werkgever_eenheid_id: null,
      }),
    );
  });
});

describe('OnboardingBanner', () => {
  const foto = { key: 'naam_en_foto', label: 'Naam en foto', dismissible: true, blocking: true };

  it('offers a step that came up while working, and lets it wait', async () => {
    signedIn({ onboarding_features: [foto] });
    renderWithProviders(<OnboardingBanner />);
    fireEvent.click(getByNlddLabel('Later'));
    await waitFor(() => expect(refreshAuthStatus).toHaveBeenCalled());
    expect(apiPost).toHaveBeenCalledWith('/api/auth/onboarding/dismiss', { feature_key: 'naam_en_foto', permanent: false });
  });

  it('is absent when nothing blocks', () => {
    signedIn({ onboarding_features: [{ ...foto, key: 'intro_handleiding', blocking: false }] });
    const { container } = renderWithProviders(<OnboardingBanner />);
    expect(container.querySelector('nldd-banner')).toBeNull();
  });
});

describe('KloptDitStep', () => {
  beforeEach(() => {
    vi.mocked(apiGet).mockResolvedValueOnce({ functie: 'adviseur', teams: [{ naam: 'Team K1', leidinggevenden: ['Lei Ding'] }] });
  });

  it('is one tap when everything is right', async () => {
    const done = vi.fn();
    const { container } = renderWithProviders(<KloptDitStep onComplete={done} />);
    await waitFor(() => expect(container.querySelector('nldd-text-cell[text="Lei Ding"]')).not.toBeNull());
    clickNldd(getByNlddLabel('Dit klopt'));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(apiPost).toHaveBeenCalledWith('/api/auth/onboarding/klopt-dit', { functie: 'adviseur', leidinggevende_klopt_niet: false, wie_wel: null });
  });
});

describe('the app on a phone', () => {
  const app = { key: 'app', label: 'App op je telefoon', dismissible: true, blocking: true };
  const inApp = (on: boolean) =>
    vi.spyOn(window, 'matchMedia').mockImplementation((media) => ({ matches: on, media, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);

  it('is not suggested inside the app itself', () => {
    const spy = inApp(true);
    expect(openSteps([app])).toEqual([]);
    spy.mockImplementation((media) => ({ matches: false, media }) as MediaQueryList);
    expect(openSteps([app])).toEqual([app]);
    spy.mockRestore();
  });

  it('has an install button only where the browser offers one', async () => {
    const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 15)');
    const { container } = renderWithProviders(<AppStep />);
    expect(container.querySelector('nldd-button')).toBeNull();
    const prompt = vi.fn().mockResolvedValue(undefined);
    fireEvent(window, Object.assign(new Event('beforeinstallprompt'), { prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) }));
    await waitFor(() => expect(container.querySelector('nldd-button')).not.toBeNull());
    clickNldd(getByNlddLabel('Installeer'));
    await waitFor(() => expect(container.querySelector('nldd-inline-dialog')).not.toBeNull());
    expect(prompt).toHaveBeenCalledOnce();
    agent.mockRestore();
  });
});
