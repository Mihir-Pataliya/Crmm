/**
 * Integration Service
 * Manages OAuth connections for Gmail, Outlook, Slack, etc.
 * Stores connection tokens in localStorage (client-side for now).
 */

import { auth } from './firebase';
import { apiFetch } from './api';
import { getBackendUrl } from './backendUrl';

export type IntegrationProvider = 'google' | 'microsoft' | 'slack' | 'whatsapp' | 'imap';

export interface ConnectedAccount {
  provider: IntegrationProvider;
  email: string;
  name: string;
  avatar?: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  connectedAt: string;
  scopes: string[];
  password?: string;
  imapHost?: string;
  smtpHost?: string;
}

export interface MailFolder {
  id: string;
  displayName: string;
  unreadItemCount: number;
}

export interface MailMessage {
  id: string;
  subject: string;
  bodyPreview: string;
  receivedDateTime: string;
  sender: { emailAddress: { address: string; name?: string } };
  toRecipients: { emailAddress: { address: string; name?: string } }[];
  ccRecipients: { emailAddress: { address: string; name?: string } }[];
  isRead: boolean;
  hasAttachments: boolean;
  parentFolderId?: string;
  body?: { contentType: 'html' | 'text' | string; content: string };
}

const STORAGE_PREFIX = 'crm_connected_accounts_';
const ANONYMOUS_STORAGE_KEY = `${STORAGE_PREFIX}anonymous`;
const MICROSOFT_RETURN_PATH_KEY = 'crm_microsoft_return_path';

const getStorageKey = (uid?: string | null) => `${STORAGE_PREFIX}${uid || auth.currentUser?.uid || 'anonymous'}`;

function readStoredAccounts(key: string): ConnectedAccount[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeStoredAccounts(key: string, accounts: ConnectedAccount[]): void {
  localStorage.setItem(key, JSON.stringify(accounts));
}

function getMergedStoredAccounts(): ConnectedAccount[] {
  const currentKey = getStorageKey();
  const currentAccounts = readStoredAccounts(currentKey);

  if (!auth.currentUser?.uid) {
    return currentAccounts;
  }

  const anonymousAccounts = readStoredAccounts(ANONYMOUS_STORAGE_KEY);
  if (anonymousAccounts.length === 0) {
    return currentAccounts;
  }

  const existingProviders = new Set(currentAccounts.map(account => account.provider));
  const merged = [...currentAccounts];

  for (const account of anonymousAccounts) {
    if (!existingProviders.has(account.provider)) {
      merged.push(account);
      existingProviders.add(account.provider);
    }
  }

  writeStoredAccounts(currentKey, merged);
  localStorage.removeItem(ANONYMOUS_STORAGE_KEY);
  return merged;
}

export const integrationService = {
  getConnected(): ConnectedAccount[] {
    return getMergedStoredAccounts();
  },

  isConnected(provider: IntegrationProvider): boolean {
    return this.getConnected().some(a => a.provider === provider);
  },

  getAccount(provider: IntegrationProvider): ConnectedAccount | null {
    return this.getConnected().find(a => a.provider === provider) || null;
  },

  save(account: ConnectedAccount): void {
    const existing = this.getConnected().filter(a => a.provider !== account.provider);
    writeStoredAccounts(getStorageKey(), [...existing, account]);
    if (auth.currentUser?.uid) {
      const anonymousAccounts = readStoredAccounts(ANONYMOUS_STORAGE_KEY).filter(a => a.provider !== account.provider);
      if (anonymousAccounts.length > 0) {
        writeStoredAccounts(ANONYMOUS_STORAGE_KEY, anonymousAccounts);
      } else {
        localStorage.removeItem(ANONYMOUS_STORAGE_KEY);
      }
    }
  },

  disconnect(provider: IntegrationProvider): void {
    const existing = this.getConnected().filter(a => a.provider !== provider);
    writeStoredAccounts(getStorageKey(), existing);
    if (auth.currentUser?.uid) {
      const anonymousAccounts = readStoredAccounts(ANONYMOUS_STORAGE_KEY).filter(a => a.provider !== provider);
      if (anonymousAccounts.length > 0) {
        writeStoredAccounts(ANONYMOUS_STORAGE_KEY, anonymousAccounts);
      } else {
        localStorage.removeItem(ANONYMOUS_STORAGE_KEY);
      }
    }
  }
};

// ─── Google OAuth (via Google Identity Services) ───────────────────────
export async function connectGoogle(clientId?: string): Promise<ConnectedAccount> {
  const actualClientId = clientId || localStorage.getItem('crm_google_client_id') || import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
  const isInvalid = !actualClientId || actualClientId.includes('PASTE_YOUR_') || actualClientId === 'placeholder';
  if (isInvalid) {
    throw new Error('Google OAuth Client ID is not configured. Please enter your Google Client ID.');
  }

  const loadGisScript = (): Promise<void> => {
    if ((window as any).google?.accounts) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Failed to load Google Identity Services'));
      document.head.appendChild(script);
    });
  };

  return loadGisScript().then(() => {
    return new Promise<ConnectedAccount>((resolve, reject) => {
      const g = (window as any).google;
      const tokenClient = g.accounts.oauth2.initTokenClient({
        client_id: actualClientId,
        scope: [
          'https://www.googleapis.com/auth/contacts.readonly',
          'https://www.googleapis.com/auth/userinfo.email',
          'https://www.googleapis.com/auth/userinfo.profile',
          'https://www.googleapis.com/auth/gmail.readonly',
          'https://www.googleapis.com/auth/calendar.events',
        ].join(' '),
        callback: async (response: any) => {
          if (response.error) {
            reject(new Error(response.error));
            return;
          }

          try {
            // Get user info
            const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
              headers: { Authorization: `Bearer ${response.access_token}` }
            });
            const user = await userRes.json();

            resolve({
              provider: 'google',
              email: user.email,
              name: user.name,
              avatar: user.picture,
              accessToken: response.access_token,
              connectedAt: new Date().toISOString(),
              scopes: ['contacts', 'gmail', 'calendar'],
            });
          } catch (e) {
            reject(e);
          }
        }
      });

      tokenClient.requestAccessToken({ prompt: 'consent' });
    });
  });
}

// ─── Microsoft OAuth (via MSAL.js) ────────────────────────────────────
let msalInstance: any = null;
let msalClientId: string | null = null;
let isHandlingMicrosoftRedirect = false;
const MICROSOFT_SCOPES = [
  'User.Read',
  'User.ReadBasic.All',
  'Contacts.Read',
  'Mail.Read',
  'Mail.ReadWrite',
  'Mail.Send',
  'Calendars.ReadWrite',
  'OnlineMeetings.ReadWrite',
  'Chat.Read',
  'Chat.ReadWrite',
  'Presence.Read',
  'Presence.Read.All',
  'offline_access',
];

function getMicrosoftClientId(preferredClientId?: string) {
  return preferredClientId || localStorage.getItem('crm_msal_client_id') || import.meta.env.VITE_MSAL_CLIENT_ID || '';
}

function clearMsalTransientCache(clientId: string) {
  const shouldDelete = (key: string) =>
    key.startsWith('msal.') &&
    (
      key.includes('interaction.status') ||
      key.includes('request.state') ||
      key.includes('nonce.id_token') ||
      key.includes('authority') ||
      key.includes('request.params') ||
      key.includes('urlHash') ||
      key.includes('origin.uri') ||
      key.includes('correlation')
    );

  for (const storage of [window.sessionStorage, window.localStorage]) {
    const keysToDelete: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key) continue;
      if (shouldDelete(key) || (clientId && key.startsWith(`msal.${clientId}`) && key.includes('interaction.status'))) {
        keysToDelete.push(key);
      }
    }
    keysToDelete.forEach(key => storage.removeItem(key));
  }
}

function extractMsalRefreshToken(clientId: string): string | undefined {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.toLowerCase().includes('refreshtoken') && key.toLowerCase().includes(clientId.toLowerCase())) {
        const val = JSON.parse(localStorage.getItem(key) || '{}');
        if (val.credentialType === 'RefreshToken' && val.secret) {
          return val.secret;
        }
      }
    }
  } catch (e) {
    console.error('Failed to extract refresh token', e);
  }
  return undefined;
}

function toMicrosoftConnectedAccount(response: any, clientId: string): ConnectedAccount {
  return {
    provider: 'microsoft',
    email: response.account?.username || '',
    name: response.account?.name || '',
    accessToken: response.accessToken,
    refreshToken: extractMsalRefreshToken(clientId),
    expiresAt: response.expiresOn?.getTime() || Date.now() + 3600000,
    connectedAt: new Date().toISOString(),
    scopes: ['contacts', 'mail', 'calendar', 'teams'],
  };
}

async function getMsalInstance(preferredClientId?: string) {
  const clientId = getMicrosoftClientId(preferredClientId);

  if (!msalInstance || msalClientId !== clientId) {
    const { PublicClientApplication } = await import('@azure/msal-browser');
    msalClientId = clientId;
    msalInstance = new PublicClientApplication({
      auth: {
        clientId: clientId || 'YOUR_CLIENT_ID', // Provide fallback or error handling
        authority: `https://login.microsoftonline.com/${import.meta.env.VITE_MSAL_TENANT_ID || 'common'}`,
        redirectUri: window.location.origin,
      },
      cache: {
        cacheLocation: 'localStorage',
      }
    });
    await msalInstance.initialize();
  }
  return msalInstance;
}

export async function connectMicrosoft(_clientId?: string): Promise<ConnectedAccount | null> {
  const actualClientId = getMicrosoftClientId(_clientId);

  if (!actualClientId || actualClientId.includes('PASTE_YOUR_') || actualClientId === 'YOUR_CLIENT_ID' || actualClientId === 'placeholder') {
    throw new Error('Microsoft/Azure App Client ID is not configured. Please check your environment variables or settings.');
  }

  localStorage.setItem('crm_msal_client_id', actualClientId);
  localStorage.setItem(MICROSOFT_RETURN_PATH_KEY, `${window.location.pathname}${window.location.search}`);
  clearMsalTransientCache(actualClientId);

  const msal = await getMsalInstance(actualClientId);
  const loginRequest = {
    scopes: MICROSOFT_SCOPES,
    prompt: 'select_account',
    redirectUri: window.location.origin,
  };

  await msal.loginRedirect(loginRequest);
  return null;
}

export async function checkMicrosoftRedirect(): Promise<ConnectedAccount | null> {
  const redirectPayload = `${window.location.search}${window.location.hash}`;
  const hasRedirectResponse = /[?#&](code|error|state)=/.test(redirectPayload);
  const hasPendingMicrosoftLogin = !!localStorage.getItem(MICROSOFT_RETURN_PATH_KEY);

  if ((!hasRedirectResponse && !hasPendingMicrosoftLogin) || isHandlingMicrosoftRedirect) {
    return null;
  }

  const actualClientId = getMicrosoftClientId();

  if (!actualClientId || actualClientId.includes('PASTE_YOUR_') || actualClientId === 'YOUR_CLIENT_ID' || actualClientId === 'placeholder') {
    return null;
  }

  isHandlingMicrosoftRedirect = true;
  const msal = await getMsalInstance(actualClientId);

  try {
    const response = await msal.handleRedirectPromise({ navigateToLoginRequestUrl: false });
    if (response) {
      if (response.account) {
        msal.setActiveAccount?.(response.account);
      }
      const returnPath = localStorage.getItem(MICROSOFT_RETURN_PATH_KEY) || window.location.pathname || '/';
      localStorage.removeItem(MICROSOFT_RETURN_PATH_KEY);
      window.history.replaceState(null, document.title, returnPath);
      window.dispatchEvent(new PopStateEvent('popstate'));
      return toMicrosoftConnectedAccount(response, actualClientId);
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message.includes('AADSTS54005') || message.includes('already redeemed')) {
      console.warn('Microsoft redirect was already handled. Start a new Microsoft connection if the account did not connect.');
    } else {
      console.error("MSAL Redirect Error:", e);
    }
    clearMsalTransientCache(actualClientId);
    localStorage.removeItem(MICROSOFT_RETURN_PATH_KEY);
    window.history.replaceState(null, document.title, window.location.pathname || '/');
  } finally {
    isHandlingMicrosoftRedirect = false;
  }
  return null;
}

export async function getValidMicrosoftToken(accountEmail: string): Promise<string | null> {
  const storedAccounts = integrationService.getConnected();
  const msAccount = storedAccounts.find(a => a.provider === 'microsoft' && (!accountEmail || a.email === accountEmail)) ||
    storedAccounts.find(a => a.provider === 'microsoft');

  // Attempt to recover refresh token if missing
  if (msAccount && !msAccount.refreshToken) {
    const recoveredToken = extractMsalRefreshToken(getMicrosoftClientId());
    if (recoveredToken) {
      msAccount.refreshToken = recoveredToken;
      integrationService.save(msAccount);
    }
  }

  if (msAccount?.refreshToken) {
    try {
      const res = await apiFetch(`${getBackendUrl()}/api/microsoft/token/refresh`, {
        method: 'POST',
        body: JSON.stringify({
          clientId: getMicrosoftClientId(),
          refreshToken: msAccount.refreshToken
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Microsoft token refresh failed.');

      msAccount.accessToken = data.accessToken;
      msAccount.refreshToken = data.refreshToken || msAccount.refreshToken;
      msAccount.expiresAt = data.expiresAt || Date.now() + 3600000;
      integrationService.save(msAccount);
      return msAccount.accessToken;
    } catch (err: any) {
      console.error('Microsoft refresh token renewal failed:', err.message);
    }
  }

  const msal = await getMsalInstance();
  const accounts = msal.getAllAccounts();
  const account = accounts.find((a: any) => a.username === accountEmail) || accounts[0];

  if (!account) return null;

  try {
    const response = await msal.acquireTokenSilent({
      scopes: ['User.Read', 'User.ReadBasic.All', 'Contacts.Read', 'Mail.Read', 'Mail.ReadWrite', 'Mail.Send', 'Calendars.ReadWrite', 'OnlineMeetings.ReadWrite', 'Chat.Read', 'Chat.ReadWrite', 'Presence.Read', 'Presence.Read.All', 'offline_access'],
      account: account
    });

    // Update stored token with new expiration
    if (msAccount) {
      msAccount.accessToken = response.accessToken;
      msAccount.expiresAt = response.expiresOn?.getTime() || Date.now() + 3600000;
      integrationService.save(msAccount);
    }

    return response.accessToken;
  } catch (err: any) {
    console.error('Silent token acquisition failed:', err.message);
    return null;
  }
}

export function isTokenExpired(account: ConnectedAccount): boolean {
  if (!account.expiresAt) return false;
  return Date.now() >= account.expiresAt - 60000;
}

export async function ensureValidToken(account: ConnectedAccount): Promise<ConnectedAccount | null> {
  if (!isTokenExpired(account)) return account;

  if (account.provider === 'microsoft') {
    const newToken = await getValidMicrosoftToken(account.email);
    if (!newToken) return null;

    const updated: ConnectedAccount = {
      ...account,
      accessToken: newToken,
      expiresAt: Date.now() + 3600000
    };
    integrationService.save(updated);
    return updated;
  }

  if (account.provider === 'google') {
    return null;
  }

  return account;
}

// ─── Fetch Google Contacts ─────────────────────────────────────────────
export async function fetchGoogleContacts(accessToken: string) {
  const res = await fetch(
    'https://people.googleapis.com/v1/people/me/connections' +
    '?personFields=names,emailAddresses,phoneNumbers,organizations,photos' +
    '&pageSize=1000&sortOrder=FIRST_NAME_ASCENDING',
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) throw new Error('Failed to fetch Google contacts');
  const data = await res.json();
  return (data.connections || []).map((p: any) => ({
    name: p.names?.[0]?.displayName || '',
    email: p.emailAddresses?.[0]?.value || '',
    phone: p.phoneNumbers?.[0]?.value || '',
    company: p.organizations?.[0]?.name || '',
    role: p.organizations?.[0]?.title || '',
    photo: p.photos?.[0]?.url || '',
    source: 'Gmail',
  }));
}

// ─── Fetch Outlook Contacts ────────────────────────────────────────────
export async function fetchOutlookContacts(accessToken: string) {
  const res = await fetch(
    'https://graph.microsoft.com/v1.0/me/contacts' +
    '?$top=999&$select=displayName,emailAddresses,mobilePhone,companyName,jobTitle',
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) throw new Error('Failed to fetch Outlook contacts');
  const data = await res.json();
  return (data.value || []).map((p: any) => ({
    name: p.displayName || '',
    email: p.emailAddresses?.[0]?.address || '',
    phone: p.mobilePhone || '',
    company: p.companyName || '',
    role: p.jobTitle || '',
    source: 'Outlook',
  }));
}

import { db, collection, addDoc, query, where, getDocs } from './firebase';

export async function syncMicrosoftContacts(connAccount: ConnectedAccount, userId?: string): Promise<number> {
  const contacts = await fetchOutlookContacts(connAccount.accessToken);
  let count = 0;
  for (const c of contacts) {
    if (!c.name && !c.email) continue;
    
    let q;
    if (c.email) {
      q = userId 
        ? query(collection(db, 'contacts'), where('email', '==', c.email), where('userId', '==', userId))
        : query(collection(db, 'contacts'), where('email', '==', c.email));
    } else if (c.phone) {
      q = userId 
        ? query(collection(db, 'contacts'), where('phone', '==', c.phone), where('userId', '==', userId))
        : query(collection(db, 'contacts'), where('phone', '==', c.phone));
    } else {
      q = userId 
        ? query(collection(db, 'contacts'), where('name', '==', c.name), where('userId', '==', userId))
        : query(collection(db, 'contacts'), where('name', '==', c.name));
    }
    
    const snap = await getDocs(q);
    if (snap.empty) {
      const initials = (c.name || c.email || '?').split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2);
      await addDoc(collection(db, 'contacts'), { 
        ...c, 
        initials, 
        userId: userId || null,
        createdAt: new Date().toISOString() 
      });
      count++;
    }
  }
  return count;
}

// ─── Microsoft Graph API (Mailbox) Helpers ────────────────────────────

export async function getMailFolders(accessToken: string) {
  const res = await fetch('https://graph.microsoft.com/v1.0/me/mailFolders?$top=100', {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (res.status === 401) throw new Error('Unauthorized');
  if (!res.ok) throw new Error('Failed to fetch mail folders');
  const data = await res.json();
  return data.value || [];
}

export async function getMessagesInFolder(accessToken: string, folderId: string, searchQuery?: string, top: number = 20, skip: number = 0) {
  let url = `https://graph.microsoft.com/v1.0/me/mailFolders/${folderId}/messages?$top=${top}&$skip=${skip}&$select=id,subject,bodyPreview,receivedDateTime,sender,toRecipients,ccRecipients,isRead,hasAttachments,parentFolderId&$orderby=receivedDateTime DESC`;
  if (searchQuery) {
    url = `https://graph.microsoft.com/v1.0/me/messages?$search="${searchQuery}"&$top=${top}&$skip=${skip}&$select=id,subject,bodyPreview,receivedDateTime,sender,toRecipients,ccRecipients,isRead,hasAttachments,parentFolderId&$orderby=receivedDateTime DESC`;
  }
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (res.status === 401) throw new Error('Unauthorized');
  if (!res.ok) throw new Error('Failed to fetch messages');
  const data = await res.json();
  return data.value || [];
}

export async function getMessage(accessToken: string, messageId: string) {
  const res = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${messageId}`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) throw new Error('Failed to fetch message details');
  return await res.json();
}

export async function sendMail(accessToken: string, to: string[], cc: string[], subject: string, bodyHTML: string) {
  const message = {
    message: {
      subject,
      body: { contentType: "HTML", content: bodyHTML },
      toRecipients: to.map(email => ({ emailAddress: { address: email } })),
      ccRecipients: cc.map(email => ({ emailAddress: { address: email } })),
    },
    saveToSentItems: "true"
  };

  const res = await fetch('https://graph.microsoft.com/v1.0/me/sendMail', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(message)
  });

  if (!res.ok) throw new Error('Failed to send email');
  return true;
}

export async function markMessageAsRead(accessToken: string, messageId: string, isRead: boolean) {
  const res = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${messageId}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ isRead })
  });
  if (!res.ok) throw new Error('Failed to mark message as read');
  return await res.json();
}

export async function moveMessage(accessToken: string, messageId: string, destinationId: string) {
  const res = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${messageId}/move`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ destinationId })
  });
  if (!res.ok) throw new Error('Failed to move message');
  return await res.json();
}

export async function deleteMessage(accessToken: string, messageId: string) {
  const res = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${messageId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) throw new Error('Failed to delete message');
  return true;
}

// ─── Microsoft Teams Graph API (Meetings) Helpers ──────────────────────

export async function createMicrosoftTeamsMeeting(
  accessToken: string,
  subject: string,
  startDateTime: string,
  endDateTime: string,
  attendeesEmails: string[]
) {
  const event = {
    subject,
    start: { dateTime: startDateTime, timeZone: "UTC" },
    end: { dateTime: endDateTime, timeZone: "UTC" },
    isOnlineMeeting: true,
    onlineMeetingProvider: "teamsForBusiness",
    attendees: attendeesEmails.map(email => ({
      emailAddress: { address: email },
      type: "required"
    }))
  };

  const res = await fetch('https://graph.microsoft.com/v1.0/me/events', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(event)
  });

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    console.error('Teams Meeting Error:', err);
    throw new Error('Failed to create Microsoft Teams meeting');
  }

  return await res.json();
}

// ─── Microsoft Teams Graph API (Chat) Helpers ──────────────────────────

export async function getTeamsChats(accessToken: string) {
  const res = await fetch('https://graph.microsoft.com/v1.0/me/chats?$top=50&$expand=members', {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (res.status === 401) throw new Error('Unauthorized');
  if (!res.ok) throw new Error('Failed to fetch Teams chats');
  const data = await res.json();
  return data.value || [];
}

export async function getTeamsChatMessages(accessToken: string, chatId: string) {
  const res = await fetch(`https://graph.microsoft.com/v1.0/chats/${chatId}/messages?$top=50`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (res.status === 401) throw new Error('Unauthorized');
  if (!res.ok) throw new Error('Failed to fetch Teams messages');
  const data = await res.json();
  return data.value || [];
}

export async function sendTeamsChatMessage(accessToken: string, chatId: string, content: string) {
  const message = {
    body: {
      contentType: 'text',
      content: content
    }
  };

  const res = await fetch(`https://graph.microsoft.com/v1.0/chats/${chatId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(message)
  });

  if (!res.ok) throw new Error('Failed to send Teams message');
  return await res.json();
}

export async function searchTeamsUsers(accessToken: string, query: string) {
  const res = await fetch(`https://graph.microsoft.com/v1.0/users?$filter=startswith(displayName,'${query}') or startswith(mail,'${query}') or startswith(userPrincipalName,'${query}')&$top=10`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) throw new Error('Failed to search directory');
  const data = await res.json();
  return data.value || [];
}

export async function createTeamsChat(accessToken: string, targetUserId: string) {
  const chatPayload = {
    chatType: 'oneOnOne',
    members: [
      {
        '@odata.type': '#microsoft.graph.aadUserConversationMember',
        roles: ['owner'],
        'user@odata.bind': `https://graph.microsoft.com/v1.0/users/me`
      },
      {
        '@odata.type': '#microsoft.graph.aadUserConversationMember',
        roles: ['owner'],
        'user@odata.bind': `https://graph.microsoft.com/v1.0/users/${targetUserId}`
      }
    ]
  };
  const res = await fetch('https://graph.microsoft.com/v1.0/chats', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(chatPayload)
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    console.error('Create Chat Error:', err);
    throw new Error('Failed to create Teams chat');
  }
  return await res.json();
}

export async function getTeamsUserPresence(accessToken: string, userId: string) {
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${userId}/presence`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) return null;
  return await res.json();
}

export async function getTeamsMultiplePresences(accessToken: string, userIds: string[]) {
  if (userIds.length === 0) return [];
  const res = await fetch('https://graph.microsoft.com/v1.0/communications/getPresencesByUserId', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ ids: userIds })
  });
  if (!res.ok) return [];
  const data = await res.json();
  return data.value || [];
}

interface GoogleLabel {
  id: string;
  name: string;
  messagesUnread?: number;
}

interface GmailHeader {
  name: string;
  value: string;
}

interface GmailPayload {
  body?: { data?: string };
  parts?: GmailPayload[];
  headers?: GmailHeader[];
}

interface GmailMessageDetails {
  id: string;
  snippet: string;
  labelIds?: string[];
  payload?: GmailPayload;
}

export async function getGoogleMailFolders(accessToken: string) {
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/labels', {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (res.status === 401) throw new Error('Unauthorized');
  if (!res.ok) throw new Error('Failed to fetch Gmail labels');
  const data = await res.json();
  const systemLabels = ['INBOX', 'SENT', 'DRAFT', 'TRASH', 'SPAM'];
  const filtered = (data.labels || []).filter((l: GoogleLabel) => systemLabels.includes(l.id));
  
  const folderMapping: Record<string, string> = {
    'INBOX': 'Inbox',
    'SENT': 'Sent Items',
    'DRAFT': 'Drafts',
    'TRASH': 'Deleted Items',
    'SPAM': 'Junk Email'
  };

  return filtered.map((l: GoogleLabel) => ({
    id: l.id,
    displayName: folderMapping[l.id] || l.name,
    unreadItemCount: l.messagesUnread || 0
  }));
}

export async function getGoogleMessagesInFolder(
  accessToken: string,
  folderId: string,
  searchQuery?: string,
  top: number = 20,
  _skip: number = 0
) {
  let url = `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${top}`;
  if (folderId && folderId !== 'SEARCH') {
    url += `&labelIds=${folderId}`;
  }
  if (searchQuery) {
    url += `&q=${encodeURIComponent(searchQuery)}`;
  }
  
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (res.status === 401) throw new Error('Unauthorized');
  if (!res.ok) throw new Error('Failed to fetch Gmail messages');
  const listData = await res.json();
  const list = listData.messages || [];
  
  const detailedMessages = [];
  for (const item of list) {
    try {
      const msgRes = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${item.id}?format=metadata&metadataHeaders=subject&metadataHeaders=from&metadataHeaders=date&metadataHeaders=to&metadataHeaders=cc`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (msgRes.ok) {
        const details = (await msgRes.json()) as GmailMessageDetails;
        
        const subject = details.payload?.headers?.find((h: GmailHeader) => h.name.toLowerCase() === 'subject')?.value || '(No Subject)';
        const fromHeader = details.payload?.headers?.find((h: GmailHeader) => h.name.toLowerCase() === 'from')?.value || 'Unknown';
        const dateHeader = details.payload?.headers?.find((h: GmailHeader) => h.name.toLowerCase() === 'date')?.value || new Date().toISOString();
        const toHeader = details.payload?.headers?.find((h: GmailHeader) => h.name.toLowerCase() === 'to')?.value || '';
        const ccHeader = details.payload?.headers?.find((h: GmailHeader) => h.name.toLowerCase() === 'cc')?.value || '';
 
        const fromEmail = fromHeader.includes('<') ? fromHeader.split('<')[1].replace('>', '') : fromHeader;
        const fromName = fromHeader.includes('<') ? fromHeader.split('<')[0].trim() : fromHeader;

        detailedMessages.push({
          id: details.id,
          subject,
          bodyPreview: details.snippet || '',
          receivedDateTime: new Date(dateHeader).toISOString(),
          sender: { emailAddress: { address: fromEmail, name: fromName } },
          toRecipients: toHeader ? [{ emailAddress: { address: toHeader, name: '' } }] : [],
          ccRecipients: ccHeader ? [{ emailAddress: { address: ccHeader, name: '' } }] : [],
          isRead: !details.labelIds?.includes('UNREAD'),
          hasAttachments: false,
          parentFolderId: folderId
        });
      }
    } catch (err) {
      console.warn('Failed to fetch Gmail message metadata:', err);
    }
  }

  return detailedMessages;
}

export async function getGoogleMessage(accessToken: string, messageId: string) {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) throw new Error('Failed to fetch Gmail message details');
  const details = (await res.json()) as GmailMessageDetails;
  
  const subject = details.payload?.headers?.find((h: GmailHeader) => h.name.toLowerCase() === 'subject')?.value || '(No Subject)';
  const fromHeader = details.payload?.headers?.find((h: GmailHeader) => h.name.toLowerCase() === 'from')?.value || 'Unknown';
  const dateHeader = details.payload?.headers?.find((h: GmailHeader) => h.name.toLowerCase() === 'date')?.value || new Date().toISOString();
  
  const getGmailBodyContent = (payload?: GmailPayload): string => {
    if (!payload) return '';
    if (payload.body?.data) {
      try {
        const base64 = payload.body.data.replace(/-/g, '+').replace(/_/g, '/');
        return decodeURIComponent(escape(window.atob(base64)));
      } catch {
        return '';
      }
    }
    if (payload.parts) {
      for (const part of payload.parts) {
        const body = getGmailBodyContent(part);
        if (body) return body;
      }
    }
    return '';
  };

  const bodyContent = getGmailBodyContent(details.payload) || details.snippet || '';
  const fromEmail = fromHeader.includes('<') ? fromHeader.split('<')[1].replace('>', '') : fromHeader;
  const fromName = fromHeader.includes('<') ? fromHeader.split('<')[0].trim() : fromHeader;

  return {
    id: details.id,
    subject,
    bodyPreview: details.snippet || '',
    receivedDateTime: new Date(dateHeader).toISOString(),
    sender: { emailAddress: { address: fromEmail, name: fromName } },
    body: { contentType: 'html', content: bodyContent },
    isRead: !details.labelIds?.includes('UNREAD')
  };
}

export async function sendGoogleMail(accessToken: string, to: string[], cc: string[], subject: string, bodyHTML: string) {
  const emailLines = [
    `To: ${to.join(', ')}`,
    cc.length > 0 ? `Cc: ${cc.join(', ')}` : '',
    `Subject: ${subject}`,
    'Content-Type: text/html; charset=utf-8',
    'MIME-Version: 1.0',
    '',
    bodyHTML
  ].filter(Boolean).join('\r\n');

  const base64Safe = window.btoa(unescape(encodeURIComponent(emailLines)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ raw: base64Safe })
  });

  if (!res.ok) throw new Error('Failed to send Gmail email');
  return true;
}

export async function markGoogleMessageAsRead(accessToken: string, messageId: string, isRead: boolean) {
  const body = isRead
    ? { removeLabelIds: ['UNREAD'] }
    : { addLabelIds: ['UNREAD'] };

  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}/modify`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error('Failed to modify Gmail message labels');
  return await res.json();
}

export async function moveGoogleMessage(accessToken: string, messageId: string, destinationId: string, sourceId: string) {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}/modify`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      addLabelIds: [destinationId],
      removeLabelIds: [sourceId]
    })
  });
  if (!res.ok) throw new Error('Failed to move Gmail message');
  return await res.json();
}

export async function deleteGoogleMessage(accessToken: string, messageId: string) {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}/trash`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) throw new Error('Failed to delete Gmail message');
  return true;
}

export async function createGoogleMeetMeeting(
  accessToken: string,
  subject: string,
  startDateTime: string,
  endDateTime: string,
  attendeesEmails: string[]
) {
  const event = {
    summary: subject,
    start: { dateTime: startDateTime, timeZone: 'UTC' },
    end: { dateTime: endDateTime, timeZone: 'UTC' },
    attendees: attendeesEmails.map(email => ({ email })),
    conferenceData: {
      createRequest: {
        requestId: `meet-${crypto.randomUUID()}`,
        conferenceSolutionKey: {
          type: 'hangoutsMeet'
        }
      }
    }
  };

  const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(event)
  });

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    console.error('Google Calendar Meet Error:', err);
    throw new Error('Failed to create Google Meet meeting: ' + (err?.error?.message || 'Unknown error'));
  }

  return await res.json();
}

// ─── DIRECT IMAP / SMTP EMAIL HELPERS ──────────────────────────────────────

export async function testImapSmtpConnection(params: {
  email: string;
  password: string;
  imapHost?: string;
  smtpHost?: string;
}) {
  const res = await apiFetch(`${getBackendUrl()}/api/email/test-connection`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to connect to email server');
  }
  return data;
}

export async function getImapFolders(params: {
  email: string;
  password: string;
  imapHost?: string;
}): Promise<MailFolder[]> {
  const res = await apiFetch(`${getBackendUrl()}/api/email/folders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to fetch folders');
  }
  return data.folders || [];
}

export async function getImapMessages(params: {
  email: string;
  password: string;
  imapHost?: string;
  folderId?: string;
  limit?: number;
  skip?: number;
}): Promise<MailMessage[]> {
  const res = await apiFetch(`${getBackendUrl()}/api/email/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to fetch messages');
  }
  return data.messages || [];
}

export async function sendImapEmail(params: {
  email: string;
  password: string;
  smtpHost?: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  body: string;
  isHtml?: boolean;
}) {
  const res = await apiFetch(`${getBackendUrl()}/api/email/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to send email');
  }
  return data;
}
