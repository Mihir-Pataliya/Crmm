import {  admin, initialized  } from './firebaseAdmin.js';

// Fetch Slack Webhook URL from Firestore settings
async function getSlackWebhookUrl() {
  if (!initialized) return null;
  try {
    const doc = await admin.firestore().collection('settings').doc('public_integrations').get();
    if (doc.exists) {
      return doc.data().slackWebhookUrl || null;
    }
  } catch (err) {
    console.error('[Slack Service] Failed to retrieve webhook URL:', err.message);
  }
  return null;
}

// Send Slack notification backend-side
async function sendSlackNotification(webhookUrlOrText, optionalText) {
  let webhookUrl = typeof webhookUrlOrText === 'string' && webhookUrlOrText.startsWith('https://hooks.slack.com/') ? webhookUrlOrText : null;
  let text = optionalText || webhookUrlOrText;

  if (!webhookUrl) {
    webhookUrl = await getSlackWebhookUrl();
  }

  if (!webhookUrl) {
    console.log('[Slack Service] Slack webhook not provided. Skipping notification.');
    return;
  }

  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    });
    if (!response.ok) {
      const errText = await response.text();
      console.error('[Slack Service] Slack API error:', errText);
    } else {
      console.log('[Slack Service] Notification sent successfully.');
    }
  } catch (err) {
    console.error('[Slack Service] Failed to post to Slack:', err.message);
  }
}

export { 
  sendSlackNotification
 };
