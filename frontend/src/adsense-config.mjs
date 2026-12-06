const publisherPattern = /^ca-pub-\d{16}$/;
const slotPattern = /^\d{1,20}$/;

export function adsAllowedAtOrigin(configuredSiteUrl, currentOrigin) {
  let publicUrl;
  let currentUrl;
  try {
    publicUrl = new URL(String(configuredSiteUrl ?? '').trim());
    currentUrl = new URL(String(currentOrigin ?? '').trim());
  } catch {
    return false;
  }
  const localHost = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;
  return publicUrl.protocol === 'https:' && currentUrl.protocol === 'https:'
    && publicUrl.origin === currentUrl.origin && !localHost.test(currentUrl.hostname);
}

export function createAdSenseConfig(environment = {}) {
  const clientId = String(environment.VITE_ADSENSE_CLIENT_ID ?? '').trim();
  const slotId = String(environment.VITE_ADSENSE_PUBLIC_SLOT_ID ?? '').trim();
  const requested = String(environment.VITE_ADSENSE_ENABLED ?? '').trim().toLowerCase() === 'true';
  const consentPlatformReady = String(environment.VITE_ADSENSE_CMP_READY ?? '').trim().toLowerCase() === 'true';
  const validPublisher = publisherPattern.test(clientId);
  const validSlot = slotPattern.test(slotId);
  const verificationCode = String(environment.VITE_ADSENSE_VERIFICATION_CODE ?? '').trim();
  const validVerification = !verificationCode || publisherPattern.test(verificationCode);
  if (!validVerification) throw new Error('VITE_ADSENSE_VERIFICATION_CODE must be the genuine ca-pub ID supplied by Google.');
  return Object.freeze({
    enabled: requested && validPublisher && validSlot && consentPlatformReady,
    clientId: validPublisher ? clientId : '',
    slotId: validSlot ? slotId : '',
    verificationCode: validVerification ? verificationCode : '',
    requested,
    ready: validPublisher && validSlot,
    consentPlatformReady,
  });
}

export const ADSENSE_CONFIG = createAdSenseConfig(import.meta.env);
