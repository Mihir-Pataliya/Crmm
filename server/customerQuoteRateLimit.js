import rateLimit from 'express-rate-limit';

export function customerQuoteRateLimitKey(req) {
  const provider = String(req.path || '').match(/^\/quote(?:\/([^/]+))?$/i)?.[1]?.toLowerCase() || 'all';
  return `${req.uid || 'unknown'}:${provider}`;
}

export const customerQuoteRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many quote searches. Please try again later.' },
  keyGenerator: customerQuoteRateLimitKey,
});
