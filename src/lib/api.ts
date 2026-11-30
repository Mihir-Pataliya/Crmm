import { auth } from './firebase';
import { getBackendUrl } from './backendUrl';

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let resolvedInput = input;
  if (typeof input === 'string') {
    if (input.startsWith('/')) {
      resolvedInput = `${getBackendUrl()}${input}`;
    } else if (input.startsWith('https://uwegrow.com.au/')) {
      resolvedInput = input.replace('https://uwegrow.com.au/', 'https://www.uwegrow.com.au/');
    } else if (input.startsWith('http://uwegrow.com.au/')) {
      resolvedInput = input.replace('http://uwegrow.com.au/', 'https://www.uwegrow.com.au/');
    }
  }

  const headers = new Headers(init?.headers);

  const user = auth.currentUser;
  if (user) {
    try {
      const idToken = await user.getIdToken();
      headers.set('Authorization', `Bearer ${idToken}`);
    } catch (err) {
      console.warn('[apiFetch] Failed to retrieve Firebase ID token:', err);
    }
  }

  // Set default JSON content type if body is present and not form data
  if (init?.body && !headers.has('Content-Type') && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(resolvedInput, {
    ...init,
    headers
  });
}

