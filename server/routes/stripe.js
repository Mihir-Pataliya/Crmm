import express from 'express';
import Stripe from 'stripe';
import crypto from 'crypto';
import {  requireFirebaseAuth, requireAdmin  } from '../security.js';
import {  sendSlackNotification  } from '../slack.js';

const router = express.Router();
const sessions = new Map();

const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;
const STRIPE_CLIENT_ID = process.env.STRIPE_CLIENT_ID;
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:3001';
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';

function safeJsonForHtml(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

// ─── DIRECT MODE: Sync using pre-configured secret key ────────────────────
router.post('/sync-direct', requireFirebaseAuth, requireAdmin, async (req, res) => {
  if (!STRIPE_SECRET_KEY) {
    return res.status(500).json({ error: 'STRIPE_SECRET_KEY not configured in server/.env' });
  }

  try {
    const stripe = Stripe(STRIPE_SECRET_KEY);
    const account = await stripe.accounts.retrieve();
    const accountName = account.business_profile?.name || account.settings?.dashboard?.display_name || 'Stripe Account';
    const accountEmail = account.email || '';

    const customers = [];
    for await (const customer of stripe.customers.list({ limit: 100 })) {
      customers.push(customer);
    }

    const charges = [];
    for await (const charge of stripe.charges.list({ limit: 100 })) {
      if (charge.status === 'succeeded') charges.push(charge);
    }

    const subscriptions = [];
    for await (const sub of stripe.subscriptions.list({ limit: 100, status: 'all' })) {
      subscriptions.push(sub);
    }

    const revenueMap = {};
    for (const charge of charges) {
      if (charge.customer) {
        revenueMap[charge.customer] = (revenueMap[charge.customer] || 0) + charge.amount / 100;
      }
    }

    const subMap = {};
    for (const sub of subscriptions) {
      if (sub.customer) subMap[sub.customer] = sub.status;
    }

    const contacts = customers.map(c => ({
      stripeId: c.id,
      name: c.name || (c.email ? c.email.split('@')[0] : 'Stripe Customer'),
      email: c.email || '',
      phone: c.phone || '',
      company: c.metadata?.company || '',
      role: c.metadata?.role || c.metadata?.title || '',
      totalRevenue: revenueMap[c.id] || 0,
      subscriptionStatus: subMap[c.id] || null,
      currency: (c.currency || 'usd').toUpperCase(),
      stripeCreated: new Date(c.created * 1000).toISOString(),
      source: 'Stripe',
    }));

    const totalRevenue = charges.reduce((sum, ch) => sum + ch.amount / 100, 0);
    const activeSubscriptions = subscriptions.filter(s => s.status === 'active').length;

    sendSlackNotification(`[Stripe Direct Sync] Sync completed for account: ${accountName} (${accountEmail}). Total Customers: ${customers.length}, Revenue: $${totalRevenue.toFixed(2)}, Active Subscriptions: ${activeSubscriptions}`).catch(console.error);

    res.json({
      contacts,
      accountName,
      accountEmail,
      stats: {
        customers: customers.length,
        revenue: totalRevenue,
        subscriptions: activeSubscriptions,
        currency: charges[0]?.currency?.toUpperCase() || 'USD',
      },
    });

  } catch (err) {
    console.error('Stripe sync error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── OAUTH MODE: Stripe Connect flow ──────────────────────────────────────
router.get('/connect', requireFirebaseAuth, requireAdmin, (req, res) => {
  if (!STRIPE_CLIENT_ID) {
    return res.status(400).json({ error: 'OAuth not configured. Use direct sync instead.' });
  }
  const sessionId = `stripe_${req.uid}_${Date.now()}_${crypto.randomUUID()}`;
  sessions.set(sessionId, {
    uid: req.uid,
    status: 'pending',
    createdAt: new Date().toISOString()
  });
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: STRIPE_CLIENT_ID,
    scope: 'read_only',
    redirect_uri: `${BACKEND_URL}/api/stripe/callback`,
    state: sessionId,
  });
  res.json({ url: `https://connect.stripe.com/oauth/authorize?${params}`, sessionId });
});

router.get('/callback', async (req, res) => {
  const { code, state: sessionId, error, error_description } = req.query;
  if (error) return res.redirect(`${FRONTEND_URL}/integrations?stripe=error&message=${encodeURIComponent(error_description || error)}`);
  const existingSession = sessions.get(sessionId);
  if (!existingSession) {
    return res.redirect(`${FRONTEND_URL}/integrations?stripe=error&message=${encodeURIComponent('Invalid or expired Stripe connection session')}`);
  }

  try {
    const platform = Stripe(STRIPE_SECRET_KEY);
    const tokenResponse = await platform.oauth.token({ grant_type: 'authorization_code', code });
    const connectedStripe = Stripe(tokenResponse.access_token);
    const account = await connectedStripe.accounts.retrieve();

    sessions.set(sessionId, {
      uid: existingSession.uid,
      status: 'connected',
      access_token: tokenResponse.access_token,
      stripe_user_id: tokenResponse.stripe_user_id,
      accountName: account.business_profile?.name || account.email || 'Stripe Account',
      accountEmail: account.email || '',
      connectedAt: new Date().toISOString(),
    });

    const message = {
      type: 'STRIPE_CONNECTED',
      sessionId,
      accountName: sessions.get(sessionId)?.accountName,
      accountEmail: sessions.get(sessionId)?.accountEmail
    };
    res.send(`<!DOCTYPE html><html><head><title>Connected</title></head>
      <body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#f0fdf4">
        <div style="text-align:center"><div style="font-size:48px">✅</div>
        <h2 style="color:#16a34a">Stripe Connected!</h2>
        <p style="color:#9ca3af;font-size:12px">Closing window...</p></div>
        <script>
          const message = ${safeJsonForHtml(message)};
          const frontendUrl = ${safeJsonForHtml(FRONTEND_URL)};
          if(window.opener){
            window.opener.postMessage(message, frontendUrl);
            setTimeout(()=>window.close(),1500);
          } else { window.location.href=frontendUrl + '/integrations?stripe=connected&sessionId=' + encodeURIComponent(message.sessionId); }
        </script></body></html>`);
  } catch (err) {
    res.redirect(`${FRONTEND_URL}/integrations?stripe=error&message=${encodeURIComponent(err.message)}`);
  }
});

router.get('/status', requireFirebaseAuth, requireAdmin, (req, res) => {
  const session = sessions.get(req.query.sessionId);
  if (session && session.uid !== req.uid) {
    return res.status(403).json({ error: 'Forbidden: Stripe session belongs to another user' });
  }
  res.json({ connected: !!session, accountName: session?.accountName || null, accountEmail: session?.accountEmail || null });
});

router.post('/sync', requireFirebaseAuth, requireAdmin, async (req, res) => {
  const session = sessions.get(req.body.sessionId);
  if (!session) return res.status(401).json({ error: 'Not connected' });
  if (session.uid !== req.uid) return res.status(403).json({ error: 'Forbidden: Stripe session belongs to another user' });
  
  try {
    const stripe = Stripe(session.access_token);
    const customers = [];
    for await (const c of stripe.customers.list({ limit: 100 })) customers.push(c);
    const charges = [];
    for await (const ch of stripe.charges.list({ limit: 100 })) { if (ch.status === 'succeeded') charges.push(ch); }
    const subscriptions = [];
    for await (const s of stripe.subscriptions.list({ limit: 100, status: 'all' })) subscriptions.push(s);

    const revenueMap = {};
    charges.forEach(ch => { if (ch.customer) revenueMap[ch.customer] = (revenueMap[ch.customer] || 0) + ch.amount / 100; });
    const subMap = {};
    subscriptions.forEach(s => { if (s.customer) subMap[s.customer] = s.status; });

    const contacts = customers.map(c => ({
      stripeId: c.id, name: c.name || c.email?.split('@')[0] || 'Customer',
      email: c.email || '', phone: c.phone || '', company: c.metadata?.company || '',
      role: c.metadata?.role || '', totalRevenue: revenueMap[c.id] || 0,
      subscriptionStatus: subMap[c.id] || null, currency: (c.currency || 'usd').toUpperCase(),
      stripeCreated: new Date(c.created * 1000).toISOString(), source: 'Stripe',
    }));

    const revenue = charges.reduce((s, c) => s + c.amount / 100, 0);
    const activeSubs = subscriptions.filter(s => s.status === 'active').length;

    sendSlackNotification(`[Stripe Connect Sync] Sync completed for account: ${session.accountName} (${session.accountEmail}). Total Customers: ${customers.length}, Revenue: $${revenue.toFixed(2)}, Active Subscriptions: ${activeSubs}`).catch(console.error);

    res.json({
      contacts, accountName: session.accountName, accountEmail: session.accountEmail,
      stats: { customers: customers.length, revenue, subscriptions: activeSubs, currency: 'USD' }
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/disconnect', requireFirebaseAuth, requireAdmin, async (req, res) => {
  const session = sessions.get(req.query.sessionId);
  if (session && session.uid !== req.uid) {
    return res.status(403).json({ error: 'Forbidden: Stripe session belongs to another user' });
  }
  sessions.delete(req.query.sessionId);
  res.json({ success: true });
});

export default router;
