import { useState, useEffect, useCallback } from 'react';
import { BASE_URL, getCsrfToken } from '@/api/client';
import { NlddButton } from '@/components/nldd/NlddButton';
import logoImg from '/logo.png?url';
import { useFormCheck } from '@/hooks/useFormCheck';
import { Input } from '@/components/common/Input';

interface AccessDeniedPageProps {
  email: string | null;
}

type RequestState =
  | { step: 'idle' }
  | { step: 'form' }
  | { step: 'submitting' }
  | { step: 'pending' }
  | { step: 'approved' }
  | { step: 'denied'; reason?: string }
  | { step: 'error'; message: string }
  | { step: 'already_pending' };

export function AccessDeniedPage({ email }: AccessDeniedPageProps) {
  const [state, setState] = useState<RequestState>({ step: 'idle' });

  const handleLogout = () => {
    window.location.href = `${BASE_URL}/api/auth/logout`;
  };

  // Check for existing pending request on mount
  useEffect(() => {
    if (!email) return;
    fetch(`${BASE_URL}/api/auth/access-request-status?email=${encodeURIComponent(email)}`, {
      credentials: 'include',
    })
      .then((res) => res.json())
      .then((data) => {
        if (data.status === 'pending') {
          setState({ step: 'pending' });
        } else if (data.status === 'denied') {
          setState({ step: 'denied', reason: data.deny_reason });
        } else if (data.status === 'approved') {
          setState({ step: 'approved' });
        }
      })
      .catch(() => {
        // Ignore — stay on idle
      });
  }, [email]);

  // Poll for status changes while pending
  useEffect(() => {
    if (state.step !== 'pending' || !email) return;

    const interval = setInterval(async () => {
      try {
        const res = await fetch(
          `${BASE_URL}/api/auth/access-request-status?email=${encodeURIComponent(email)}`,
          { credentials: 'include' }
        );
        const data = await res.json();
        if (data.status === 'approved') {
          setState({ step: 'approved' });
        } else if (data.status === 'denied') {
          setState({ step: 'denied', reason: data.deny_reason });
        }
      } catch {
        // Ignore polling errors
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [state.step, email]);

  // Auto-reload when approved
  useEffect(() => {
    if (state.step === 'approved') {
      const timer = setTimeout(() => window.location.reload(), 1500);
      return () => clearTimeout(timer);
    }
  }, [state.step]);

  const handleSubmit = useCallback(
    async (naam: string, oudeEmail: string) => {
      if (!email) return;

      setState({ step: 'submitting' });
      try {
        const res = await fetch(`${BASE_URL}/api/auth/request-access`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': getCsrfToken(),
          },
          credentials: 'include',
          body: JSON.stringify({ email, naam, ...(oudeEmail ? { oude_email: oudeEmail } : {}) }),
        });

        if (!res.ok) {
          if (res.status === 429) {
            setState({ step: 'error', message: 'Je hebt dit net al een paar keer geprobeerd. Wacht even en probeer het opnieuw.' });
            return;
          }
          setState({ step: 'error', message: 'Er ging iets mis. Probeer het later opnieuw.' });
          return;
        }

        const data = await res.json();
        if (data.status === 'already_allowed') {
          setState({ step: 'approved' });
        } else if (data.status === 'already_pending') {
          setState({ step: 'already_pending' });
        } else {
          setState({ step: 'pending' });
        }
      } catch {
        setState({ step: 'error', message: 'Er is geen verbinding met Bouwmeester. Probeer het later opnieuw.' });
      }
    },
    [email]
  );

  return (
    <nldd-shell background="tinted">
      <nldd-page>
        {/* One alignment for the whole card. The section was set to `left` while
            the container inside it was `center`, so the logo and the title were
            centred and everything below them was not. */}
        <nldd-simple-section width="480px" horizontal-alignment="center" vertical-alignment="center">
          <nldd-container gap="24" horizontal-alignment="center">
            <nldd-container gap="12" horizontal-alignment="center">
              <nldd-image src={logoImg} alt="Bouwmeester" width="80" height={80} shape="circle" />
              <nldd-title size="display-3">
                <h1>Bouwmeester</h1>
              </nldd-title>
            </nldd-container>

            <nldd-inline-dialog
              variant="alert"
              horizontal-alignment="center"
              text="Je hebt nog geen toegang"
              {...(email ? { 'supporting-text': `Ingelogd als ${email}` } : {})}
            />
            {/* Below the message, not inside it: there the buttons were only
                as wide as its text, next to a full-width one underneath. */}
            <nldd-container gap="16">
              {state.step === 'idle' && (
                <>
                  <nldd-text color="secondary" horizontal-alignment="center">
                    <p>Vraag toegang aan. Een beheerder kijkt er dan naar.</p>
                  </nldd-text>
                  <NlddButton
                    text="Toegang aanvragen"
                    width="full"
                    onClick={() => setState({ step: 'form' })}
                  />
                </>
              )}

              {state.step === 'form' && <AccessRequestForm onSubmit={handleSubmit} />}

              {state.step === 'submitting' && (
                <nldd-text color="secondary" horizontal-alignment="center"><p>Verzoek wordt verstuurd...</p></nldd-text>
              )}

              {(state.step === 'pending' || state.step === 'already_pending') && (
                <nldd-banner
                  variant="warning"
                  size="sm"
                  text="Je verzoek is verstuurd."
                  supporting-text="Een beheerder kijkt ernaar. Laat deze pagina open, dan kun je meteen door zodra het mag."
                />
              )}

              {state.step === 'approved' && (
                <nldd-banner
                  variant="success"
                  size="sm"
                  text="Je hebt toegang!"
                  supporting-text="Bouwmeester wordt geopend..."
                />
              )}

              {state.step === 'denied' && (
                <>
                  <nldd-banner
                    variant="critical"
                    size="sm"
                    text="Je verzoek is afgewezen."
                    {...(state.reason ? { 'supporting-text': `Reden: ${state.reason}` } : {})}
                  />
                  <NlddButton
                    text="Opnieuw aanvragen"
                    width="full"
                    onClick={() => setState({ step: 'form' })}
                  />
                </>
              )}

              {state.step === 'error' && (
                <>
                  <nldd-text color="critical" horizontal-alignment="center"><p>{state.message}</p></nldd-text>
                  <NlddButton
                    text="Opnieuw proberen"
                    variant="neutral-transparent"
                    onClick={() => setState({ step: 'idle' })}
                  />
                </>
              )}
            </nldd-container>

            <NlddButton
              text="Inloggen met een ander account"
              variant="secondary"
              width="full"
              onClick={handleLogout}
            />
          </nldd-container>
        </nldd-simple-section>
      </nldd-page>
    </nldd-shell>
  );
}

/**
 * The name form lives in its own component so its field mounts together with
 * the hook that listens to it. `useNlddEvent` attaches in an effect that only
 * reruns when its deps change; with the field rendered conditionally inside the
 * page, that effect ran while the ref was still null (the idle step) and never
 * again, so typing never reached state and the submit button stayed disabled.
 */
function AccessRequestForm({ onSubmit }: { onSubmit: (naam: string, oudeEmail: string) => void }) {
  const [naam, setNaam] = useState('');
  const [oudeEmail, setOudeEmail] = useState('');
  const oud = oudeEmail.trim();
  const { errors, check } = useFormCheck({
    naam: !naam.trim() && 'Je naam moet ingevuld zijn.',
    oudeEmail: oud !== '' && !/^\S+@\S+\.\S+$/.test(oud) && 'Het oude e-mailadres moet een volledig adres zijn.',
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (check()) onSubmit(naam.trim(), oud);
  };

  return (
    // nldd-form sets container-type: inline-size, so in the centered parent it
    // would shrink to nothing; the full-width container gives it a width.
    <nldd-container>
      <nldd-form>
      <form noValidate onSubmit={handleSubmit}>
      <nldd-container gap="12">
        <Input
          label="Je volledige naam"
          value={naam}
          onChange={(e) => setNaam(e.target.value)}
          autoComplete="name"
          required
          error={errors.naam}
        />
        <Input
          label="Je oude e-mailadres"
          type="email"
          value={oudeEmail}
          onChange={(e) => setOudeEmail(e.target.value)}
          helperText="Alleen als je Bouwmeester eerder met een ander adres gebruikte. Een beheerder kan je dan je profiel teruggeven."
          error={errors.oudeEmail}
        />
        <NlddButton type="submit" text="Verstuur verzoek" width="full" />
      </nldd-container>
      </form>
      </nldd-form>
    </nldd-container>
  );
}
