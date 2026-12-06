import API from './api-contract.json' with { type: 'json' };
import { publicOrigin } from './public-routes.mjs';

export async function getPublicHealth({ baseUrl = import.meta.env?.VITE_API_BASE_URL, signal } = {}) {
  const origin = publicOrigin(baseUrl, 'VITE_API_BASE_URL');
  if (!origin) throw new Error('The public API URL is missing.');

  const deadline = AbortSignal.timeout(75000);
  const response = await fetch(new URL(API.health.path, origin), {
    method: API.health.method,
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  if (!response.ok) throw new Error(`The public API request failed (HTTP ${response.status}).`);
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json' || (await response.json())?.status !== 'ok') {
    throw new Error('The public API returned an invalid health response.');
  }
}

export async function api(endpoint, { body, signal, timeout = 30000 } = {}) {
  const headers = { 'X-KL-ERP-Local': '1' };
  if (body) headers['Content-Type'] = 'application/json';
  const deadline = AbortSignal.timeout(timeout);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let response;
  let raw;
  try {
    response = await fetch(endpoint.path, {
      method: endpoint.method, headers, body: body ? JSON.stringify(body) : undefined,
      signal: requestSignal, cache: 'no-store', mode: 'same-origin', credentials: 'same-origin',
    });
    raw = await response.text();
  } catch (error) {
    if (signal?.aborted) throw error;
    if (deadline.aborted) throw new Error('The request timed out while waiting for academic data.');
    if (response) {
      const interrupted = new Error('The local backend connection ended before the response finished.');
      interrupted.status = response.status;
      throw interrupted;
    }
    throw new Error('Could not connect to the local backend. Check that KLU ST is running.');
  }

  let data;
  try { data = JSON.parse(raw); } catch { /* The HTTP status still identifies the failure. */ }
  if (response.ok && data !== undefined) return data;
  let message;
  if ([404, 405].includes(response.status)) {
    message = 'The running backend does not support this API route. Restart KLU ST.';
  } else if (typeof data?.detail === 'string') {
    message = data.detail;
  } else if (response.status === 401) {
    message = 'Your ERP session has expired. Sign in again to continue.';
  } else if (response.status === 504) {
    message = 'The backend timed out waiting for ERP. Try again.';
  } else if (response.status === 502) {
    message = 'The backend could not get a valid response from ERP.';
  } else if (response.ok) {
    message = 'The local backend returned an unexpected response format.';
  } else {
    message = `The local API request failed (HTTP ${response.status}).`;
  }
  const error = new Error(message);
  error.status = response.status;
  throw error;
}
