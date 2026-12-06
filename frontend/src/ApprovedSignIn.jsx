import { useEffect, useState } from 'react';
import API from './api-contract.json';

const feedbackMessages = {
  invalid_credentials: 'ERP rejected the student ID or password. Refresh the CAPTCHA and try again.',
  invalid_verification: 'ERP rejected the verification code. Refresh the CAPTCHA and try again.',
  invalid_mfa: 'ERP rejected the MFA code. Refresh the CAPTCHA and try again.',
  challenge_expired: 'The CAPTCHA expired. Refresh it to continue.',
  mfa_required: 'Complete the university’s additional verification to continue.',
  login_rejected: 'ERP returned to sign-in. Refresh the CAPTCHA and check your entries.',
  unavailable: 'The university sign-in service is unavailable. Try again.',
};

export function ApprovedSignIn({ session, reachable, busy, pending, statusUnavailable, onRefresh, onSubmit }) {
  const [year, setYear] = useState('');
  const [semester, setSemester] = useState('');
  const [visiblePasswordFor, setVisiblePasswordFor] = useState(null);
  const [discardedChallenge, setDiscardedChallenge] = useState(null);
  const [filledChallenge, setFilledChallenge] = useState(null);
  const [clock, setClock] = useState(Date.now);
  const [image, setImage] = useState(null);
  const { challenge, feedback, login_url: loginUrl, submit_url: submitUrl, requires_mfa: requiresMfa } = session;
  const relayed = session.mode === 'relay';
  const expires = challenge ? Date.parse(challenge.expires_at) : 0;
  const expired = !!challenge && expires <= Math.max(clock, Date.now());
  const selectedYear = challenge?.academic_years.some((option) => option.value === year) ? year : '';
  const semesters = challenge?.semesters_by_year[selectedYear] ?? [];
  const selectedSemester = semesters.some((option) => option.value === semester) ? semester : '';
  const configured = reachable && (relayed || session.mode === 'direct');
  const providerMfa = !relayed && feedback?.code === 'mfa_required';
  const used = !!challenge && (discardedChallenge === challenge.id ||
    (feedback?.challenge_id === challenge.id && ['invalid_credentials', 'invalid_verification', 'challenge_expired', 'unavailable'].includes(feedback.code)));
  const activeChallenge = configured && !expired && !used && !providerMfa ? challenge : null;
  const imageKey = activeChallenge?.id;
  const sourceUrl = activeChallenge && (relayed ? API.captcha.path : activeChallenge.image_url);
  const currentImage = image?.key === imageKey && image?.sourceUrl === sourceUrl ? image : null;
  const locked = !configured || !activeChallenge || (!relayed && !submitUrl) || busy || pending || statusUnavailable || !currentImage?.loaded;
  const canSubmit = !locked && (relayed ? filledChallenge === imageKey : !!selectedYear && !!selectedSemester);
  const showPassword = !locked && imageKey === visiblePasswordFor;

  useEffect(() => {
    if (!expires) return;
    const delay = expires - Date.now();
    if (delay <= 0) return;
    const timer = setTimeout(() => setClock(Date.now()), Math.min(delay + 25, 2147483647));
    return () => clearTimeout(timer);
  }, [clock, expires]);

  useEffect(() => {
    if (!sourceUrl) {
      setImage(null);
      return;
    }
    const controller = new AbortController();
    let objectUrl;
    const reportImageError = (error) => {
      if (!controller.signal.aborted) setImage({ key: imageKey, sourceUrl, error });
    };
    async function loadImage() {
      try {
        const response = await fetch(sourceUrl, {
          method: relayed ? API.captcha.method : 'GET',
          headers: relayed ? { 'X-KL-ERP-Local': '1', 'X-KL-ERP-Challenge': imageKey } : undefined,
          credentials: relayed ? 'same-origin' : 'include', mode: relayed ? 'same-origin' : 'cors',
          redirect: 'error', referrerPolicy: 'no-referrer',
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        });
        const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
        if (!response.ok || !['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'].includes(type)) {
          response.body?.cancel().catch(() => {});
          reportImageError(response.ok ? 'The approved CAPTCHA endpoint did not return an image.'
            : `The approved CAPTCHA endpoint returned HTTP ${response.status}.`);
          return;
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setImage({ key: imageKey, sourceUrl, objectUrl });
      } catch (problem) {
        reportImageError(problem.name === 'TimeoutError' ? 'The approved CAPTCHA request timed out.'
          : relayed ? 'The browser could not reach the local CAPTCHA endpoint.'
            : 'The browser could not load the approved CAPTCHA. Check connectivity and the provider’s CORS settings.');
      }
    }
    loadImage();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imageKey, relayed, sourceUrl]);

  function trackRequiredInputs(event) {
    if (!relayed) return;
    const inputs = event.currentTarget.elements;
    const hasValue = (name) => Boolean(inputs.namedItem(name)?.value.trim());
    const complete = hasValue('student_id') && inputs.namedItem('password').value && hasValue('verification_code') &&
      (!requiresMfa || hasValue('mfa_code'));
    setFilledChallenge(complete ? imageKey : null);
  }

  function submit(event) {
    event.preventDefault();
    if (!canSubmit || Date.now() >= expires) return;
    const form = event.currentTarget;
    const body = new URLSearchParams(new FormData(form));
    form.elements.namedItem('password').value = '';
    form.elements.namedItem('verification_code').value = '';
    const mfaInput = form.elements.namedItem('mfa_code');
    if (mfaInput) mfaInput.value = '';
    setVisiblePasswordFor(null);
    setFilledChallenge(null);
    if (!relayed) setDiscardedChallenge(challenge.id);
    onSubmit(submitUrl, body, challenge.id, relayed ? null : { academic_year: selectedYear, semester: selectedSemester });
  }

  function refresh() {
    setVisiblePasswordFor(null);
    setFilledChallenge(null);
    if (challenge) setDiscardedChallenge(challenge.id);
    onRefresh();
  }

  return (
    <section className="sign-in" aria-labelledby="approved-sign-in" aria-busy={busy || pending}>
      <h2 id="approved-sign-in">Student sign-in</h2>
      {!!feedback && <p role="status" className={feedback.code === 'mfa_required' ? 'session' : 'error'}>
        {relayed && feedback.code === 'mfa_required'
          ? 'ERP requires MFA for this account. Enter the MFA code, password, and CAPTCHA to continue.'
          : feedbackMessages[feedback.code]}
      </p>}
      {configured && providerMfa && !!loginUrl && <ProviderFrame url={loginUrl} title="University verification" />}
      {pending && !providerMfa && <p role="status" className="loading"><span aria-hidden="true" />Waiting for ERP sign-in…</p>}
      {expired && !pending && !providerMfa && feedback?.code !== 'challenge_expired' && (
        <p role="status" className="error">The CAPTCHA expired. Refresh it to continue.</p>
      )}
      <form key={imageKey} className="credential-form" method={API.login.method} action={relayed ? API.login.path : submitUrl ?? undefined}
        onInput={trackRequiredInputs} onSubmit={submit}>
        {challenge && <input type="hidden" name="challenge_id" value={challenge.id} />}
        <label>
          Student ID
          <input name="student_id" autoComplete="username" autoCapitalize="none" required disabled={locked} />
        </label>
        <div className="password-field">
          <label htmlFor="erp-password">ERP password</label>
          <div className="password-control">
            <input id="erp-password" name="password" type={showPassword ? 'text' : 'password'}
              autoComplete="current-password" required disabled={locked} />
            <button type="button" className="secondary" onClick={() => setVisiblePasswordFor(showPassword ? null : imageKey)} disabled={locked}>
              {showPassword ? 'Hide password' : 'Show password'}
            </button>
          </div>
        </div>
        <div className="challenge">
          {currentImage?.objectUrl && !currentImage.error ? (
            <img src={currentImage.objectUrl} width="120" height="50" alt="ERP verification challenge"
              onLoad={() => setImage({ ...currentImage, loaded: true })}
              onError={() => setImage({ ...currentImage, error: 'The approved CAPTCHA image could not be displayed.' })} />
          ) : (
            <span className="captcha-status">{configured && !providerMfa && (busy || (activeChallenge && !currentImage?.error))
              ? 'Loading CAPTCHA…' : 'CAPTCHA unavailable'}</span>
          )}
          <button type="button" className="secondary" onClick={refresh}
            disabled={!configured || busy || pending || providerMfa || statusUnavailable}>Refresh CAPTCHA</button>
          {currentImage?.error && (
            <span className="error" role="status">{currentImage.error} Refresh it to try again.</span>
          )}
        </div>
        <label>
          Verification code
          <input name="verification_code" autoComplete="off" autoCapitalize="none" spellCheck={false} required disabled={locked} />
        </label>
        {relayed && requiresMfa && <label>
          MFA code
          <input name="mfa_code" autoComplete="one-time-code" spellCheck={false} required disabled={locked} />
        </label>}
        {!relayed && <label>
          Academic year
          <select value={selectedYear} onChange={(event) => { setYear(event.target.value); setSemester(''); }} disabled={locked} required>
            <option value="" disabled>Select academic year</option>
            {challenge?.academic_years.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>}
        {!relayed && <label>
          Semester
          <select value={selectedSemester} onChange={(event) => setSemester(event.target.value)} disabled={locked || !selectedYear} required>
            <option value="" disabled>Select semester</option>
            {semesters.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>}
        {relayed && <p className="session">Choose the academic year and semester after signing in.</p>}
        <button className="login-submit" disabled={!canSubmit}>Sign in to ERP</button>
      </form>
    </section>
  );
}

function ProviderFrame({ url, title }) {
  return <iframe src={url} title={title} referrerPolicy="no-referrer" sandbox="allow-forms allow-scripts allow-same-origin" />;
}
