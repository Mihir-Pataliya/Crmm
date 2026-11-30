import express from 'express';
import {  requireFirebaseAuth  } from '../security.js';
const router = express.Router();

// Required variables from env
const MICROSOFT_TENANT_ID = process.env.MICROSOFT_TENANT_ID || 'common';
const MICROSOFT_SCOPES = [
  'openid', 'profile', 'email', 'offline_access', 'User.Read', 'User.ReadBasic.All',
  'Contacts.Read', 'Mail.Read', 'Mail.ReadWrite', 'Mail.Send', 'Calendars.ReadWrite',
  'OnlineMeetings.ReadWrite', 'Chat.Read', 'Chat.ReadWrite', 'Presence.Read', 'Presence.Read.All'
].join(' ');

// ─── Microsoft Graph Device Code Auth ─────────────────────────────────────
// Avoids popup and redirect URI issues. The CRM shows a short Microsoft code,
// while the backend polls Microsoft and returns real Graph tokens after approval.
router.post('/device/start', requireFirebaseAuth, async (req, res) => {
  const clientId = String(req.body?.clientId || process.env.VITE_MSAL_CLIENT_ID || '').trim();
  if (!clientId || clientId.includes('PASTE_YOUR_') || clientId === 'YOUR_CLIENT_ID' || clientId === 'placeholder') {
    return res.status(400).json({ error: 'Microsoft/Azure App Client ID is not configured.' });
  }

  try {
    const tokenRes = await fetch(`https://login.microsoftonline.com/${MICROSOFT_TENANT_ID}/oauth2/v2.0/devicecode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        scope: MICROSOFT_SCOPES
      })
    });

    const data = await tokenRes.json();
    if (!tokenRes.ok) {
      return res.status(tokenRes.status).json({ error: data.error_description || data.error || 'Unable to start Microsoft device sign-in.' });
    }

    res.json({
      deviceCode: data.device_code,
      userCode: data.user_code,
      verificationUri: data.verification_uri,
      verificationUriComplete: data.verification_uri_complete,
      expiresIn: data.expires_in,
      interval: data.interval,
      message: data.message
    });
  } catch (err) {
    console.error('[Microsoft Device] start failed:', err.message);
    res.status(500).json({ error: 'Unable to contact Microsoft device authorization service.' });
  }
});

router.post('/device/token', requireFirebaseAuth, async (req, res) => {
  const clientId = String(req.body?.clientId || process.env.VITE_MSAL_CLIENT_ID || '').trim();
  const deviceCode = String(req.body?.deviceCode || '').trim();
  if (!clientId || !deviceCode) {
    return res.status(400).json({ error: 'Missing Microsoft client ID or device code.' });
  }

  try {
    const tokenRes = await fetch(`https://login.microsoftonline.com/${MICROSOFT_TENANT_ID}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: clientId,
        device_code: deviceCode
      })
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok) {
      const pending = tokenData.error === 'authorization_pending' || tokenData.error === 'slow_down';
      return res.status(pending ? 202 : tokenRes.status).json({
        pending,
        error: tokenData.error,
        message: tokenData.error_description || tokenData.error || 'Microsoft authorization is still pending.'
      });
    }

    const meRes = await fetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });
    const me = meRes.ok ? await meRes.json() : {};

    res.json({
      provider: 'microsoft',
      email: me.mail || me.userPrincipalName || '',
      name: me.displayName || me.mail || me.userPrincipalName || 'Microsoft Account',
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: Date.now() + ((tokenData.expires_in || 3600) * 1000),
      connectedAt: new Date().toISOString(),
      scopes: ['contacts', 'mail', 'calendar', 'teams']
    });
  } catch (err) {
    console.error('[Microsoft Device] token failed:', err.message);
    res.status(500).json({ error: 'Unable to complete Microsoft device sign-in.' });
  }
});

router.post('/token/refresh', requireFirebaseAuth, async (req, res) => {
  const clientId = String(req.body?.clientId || process.env.VITE_MSAL_CLIENT_ID || '').trim();
  const refreshToken = String(req.body?.refreshToken || '').trim();
  if (!clientId || !refreshToken) {
    return res.status(400).json({ error: 'Missing Microsoft client ID or refresh token.' });
  }

  try {
    const tokenRes = await fetch(`https://login.microsoftonline.com/${MICROSOFT_TENANT_ID}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: refreshToken,
        scope: MICROSOFT_SCOPES
      })
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok) {
      return res.status(tokenRes.status).json({ error: tokenData.error_description || tokenData.error || 'Microsoft token refresh failed.' });
    }

    res.json({
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || refreshToken,
      expiresAt: Date.now() + ((tokenData.expires_in || 3600) * 1000)
    });
  } catch (err) {
    console.error('[Microsoft Device] refresh failed:', err.message);
    res.status(500).json({ error: 'Unable to refresh Microsoft token.' });
  }
});


export default router;
