import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from '@testing-library/react';
import { clickNldd, getByNlddLabel, renderWithProviders } from '@/test/utils';
import { apiPost } from '@/api/client';
import { useAuth } from '@/contexts/AuthContext';
import { ToastProvider } from '@/contexts/ToastContext';
import { ProfileStep } from './ProfileStep';
import { OnboardingBanner } from './OnboardingBanner';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: vi.fn() }));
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
