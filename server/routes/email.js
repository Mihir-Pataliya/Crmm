import express from 'express';
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { requireFirebaseAuth } from '../security.js';

const router = express.Router();

function resolveHostConfig(email, customImapHost, customSmtpHost) {
  const domain = email.split('@')[1]?.toLowerCase() || '';

  let imapHost = customImapHost?.trim() || '';
  let imapPort = 993;
  let imapSecure = true;

  let smtpHost = customSmtpHost?.trim() || '';
  let smtpPort = 587;
  let smtpSecure = false;

  if (['outlook.com', 'hotmail.com', 'live.com', 'msn.com'].includes(domain) || domain.includes('humefreight')) {
    imapHost = imapHost || 'outlook.office365.com';
    smtpHost = smtpHost || 'smtp.office365.com';
  } else if (['gmail.com', 'googlemail.com'].includes(domain)) {
    imapHost = imapHost || 'imap.gmail.com';
    smtpHost = smtpHost || 'smtp.gmail.com';
    smtpPort = 465;
    smtpSecure = true;
  } else if (['yahoo.com', 'ymail.com'].includes(domain)) {
    imapHost = imapHost || 'imap.mail.yahoo.com';
    smtpHost = smtpHost || 'smtp.mail.yahoo.com';
    smtpPort = 465;
    smtpSecure = true;
  } else {
    imapHost = imapHost || 'outlook.office365.com';
    smtpHost = smtpHost || 'smtp.office365.com';
  }

  return { imapHost, imapPort, imapSecure, smtpHost, smtpPort, smtpSecure };
}

router.post('/test-connection', requireFirebaseAuth, async (req, res) => {
  const { email, password, imapHost: userImap, smtpHost: userSmtp } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and App Password are required.' });
  }

  const { imapHost, imapPort, imapSecure, smtpHost, smtpPort, smtpSecure } = resolveHostConfig(email, userImap, userSmtp);

  try {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      auth: {
        user: email.trim(),
        pass: password.trim()
      },
      tls: {
        ciphers: 'SSLv3',
        rejectUnauthorized: false
      }
    });

    await transporter.verify();

    const client = new ImapFlow({
      host: imapHost,
      port: imapPort,
      secure: imapSecure,
      auth: {
        user: email.trim(),
        pass: password.trim()
      },
      logger: false,
      tls: { rejectUnauthorized: false }
    });

    await client.connect();
    await client.logout();

    res.json({
      ok: true,
      message: 'Successfully connected to both SMTP and IMAP servers!',
      config: { email, imapHost, smtpHost }
    });
  } catch (err) {
    console.error('[IMAP/SMTP Test Error]:', err.message);
    let errorMessage = err.message || 'Failed to authenticate with IMAP/SMTP server. Please check your email and App Password.';
    
    // Provide user-friendly guidance for Microsoft 365 tenant SMTP restrictions
    if (errorMessage.includes('SmtpClientAuthentication is disabled') || errorMessage.includes('535 5.7.139') || errorMessage.includes('smtp_auth_disabled')) {
      errorMessage = 'Microsoft 365 has SMTP Authentication disabled for this tenant. To fix: in Microsoft 365 Admin Center (admin.microsoft.com), go to Users > Active users > select ' + (email || 'this mailbox') + ' > Mail > Manage email apps > check "Authenticated SMTP" and Save. Alternatively, connect via the "OAuth 2.0 Web Login" tab.';
    }

    res.status(400).json({
      ok: false,
      error: errorMessage
    });
  }
});

router.post('/folders', requireFirebaseAuth, async (req, res) => {
  const { email, password, imapHost: userImap } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password required' });
  }

  const { imapHost, imapPort, imapSecure } = resolveHostConfig(email, userImap);

  const client = new ImapFlow({
    host: imapHost,
    port: imapPort,
    secure: imapSecure,
    auth: { user: email.trim(), pass: password.trim() },
    logger: false,
    tls: { rejectUnauthorized: false }
  });

  try {
    await client.connect();
    const mailboxes = await client.list();
    await client.logout();

    const formatted = mailboxes.map(box => {
      let displayName = box.name;
      if (box.specialUse === '\\Inbox' || box.path.toUpperCase() === 'INBOX') displayName = 'Inbox';
      else if (box.specialUse === '\\Sent' || box.path.toLowerCase().includes('sent')) displayName = 'Sent Items';
      else if (box.specialUse === '\\Drafts' || box.path.toLowerCase().includes('draft')) displayName = 'Drafts';
      else if (box.specialUse === '\\Trash' || box.path.toLowerCase().includes('trash') || box.path.toLowerCase().includes('deleted')) displayName = 'Deleted Items';
      else if (box.specialUse === '\\Junk' || box.path.toLowerCase().includes('junk') || box.path.toLowerCase().includes('spam')) displayName = 'Junk Email';

      return {
        id: box.path,
        displayName,
        unreadItemCount: box.status?.unseen || 0
      };
    });

    res.json({ folders: formatted });
  } catch (err) {
    console.error('[IMAP Folders Error]:', err.message);
    res.status(500).json({ error: 'Failed to fetch mail folders: ' + err.message });
  }
});

router.post('/messages', requireFirebaseAuth, async (req, res) => {
  const { email, password, imapHost: userImap, folderId = 'INBOX', limit = 20, skip = 0 } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password required' });
  }

  const { imapHost, imapPort, imapSecure } = resolveHostConfig(email, userImap);

  const client = new ImapFlow({
    host: imapHost,
    port: imapPort,
    secure: imapSecure,
    auth: { user: email.trim(), pass: password.trim() },
    logger: false,
    tls: { rejectUnauthorized: false }
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock(folderId);

    const messages = [];
    try {
      const status = client.mailbox;
      const totalMessages = status.exists || 0;

      if (totalMessages > 0) {
        const endSeq = Math.max(1, totalMessages - skip);
        const startSeq = Math.max(1, endSeq - limit + 1);
        const range = `${startSeq}:${endSeq}`;

        for await (const message of client.fetch(range, { envelope: true, source: true, flags: true })) {
          const parsed = await simpleParser(message.source);

          messages.push({
            id: String(message.uid),
            subject: message.envelope.subject || '(No Subject)',
            bodyPreview: parsed.text ? parsed.text.slice(0, 160).replace(/\s+/g, ' ') : '',
            receivedDateTime: message.envelope.date ? new Date(message.envelope.date).toISOString() : new Date().toISOString(),
            sender: {
              emailAddress: {
                address: message.envelope.from?.[0]?.address || '',
                name: message.envelope.from?.[0]?.name || message.envelope.from?.[0]?.address || ''
              }
            },
            toRecipients: (message.envelope.to || []).map(t => ({
              emailAddress: { address: t.address || '', name: t.name || '' }
            })),
            ccRecipients: (message.envelope.cc || []).map(c => ({
              emailAddress: { address: c.address || '', name: c.name || '' }
            })),
            isRead: message.flags.has('\\Seen'),
            hasAttachments: (parsed.attachments && parsed.attachments.length > 0) || false,
            parentFolderId: folderId,
            body: {
              contentType: parsed.html ? 'html' : 'text',
              content: parsed.html || parsed.textAsHtml || parsed.text || ''
            }
          });
        }
      }
    } finally {
      lock.release();
    }

    await client.logout();

    messages.sort((a, b) => new Date(b.receivedDateTime).getTime() - new Date(a.receivedDateTime).getTime());

    res.json({ messages });
  } catch (err) {
    console.error('[IMAP Messages Error]:', err.message);
    res.status(500).json({ error: 'Failed to fetch messages: ' + err.message });
  }
});

router.post('/send', requireFirebaseAuth, async (req, res) => {
  const { email, password, smtpHost: userSmtp, to, cc, bcc, subject, body, isHtml } = req.body || {};

  if (!email || !password || !to) {
    return res.status(400).json({ error: 'Email, password, and recipient are required.' });
  }

  const { smtpHost, smtpPort, smtpSecure } = resolveHostConfig(email, undefined, userSmtp);

  try {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      auth: {
        user: email.trim(),
        pass: password.trim()
      },
      tls: {
        ciphers: 'SSLv3',
        rejectUnauthorized: false
      }
    });

    const mailOptions = {
      from: email.trim(),
      to,
      cc: cc || undefined,
      bcc: bcc || undefined,
      subject: subject || '',
      [isHtml !== false ? 'html' : 'text']: body || ''
    };

    const info = await transporter.sendMail(mailOptions);

    res.json({
      ok: true,
      messageId: info.messageId,
      response: info.response
    });
  } catch (err) {
    console.error('[SMTP Send Error]:', err.message);
    res.status(500).json({ error: 'Failed to send email: ' + err.message });
  }
});

export default router;
