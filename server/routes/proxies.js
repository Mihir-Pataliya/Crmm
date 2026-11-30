import express from 'express';
import {  createProxyMiddleware  } from 'http-proxy-middleware';
import rateLimit from 'express-rate-limit';
import {  requireFirebaseAuth  } from '../security.js';
import { requireOneWorldApiMode } from '../integrations/oneWorldRealBooking.js';

const router = express.Router();

// Rate limiting for external proxies to prevent abuse
// Allows 50 proxy requests per 10 minutes per IP
const proxyRateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  message: { error: 'Too many requests to external carriers, please try again later.' }
});

router.use('/oneworld', requireFirebaseAuth, requireOneWorldApiMode, proxyRateLimiter, createProxyMiddleware({
  target: 'https://dev-api.oneworldcourier.com.au',
  changeOrigin: true,
  pathRewrite: { '^/api/oneworld': '' }
}));

router.use('/bigpost', requireFirebaseAuth, proxyRateLimiter, createProxyMiddleware({
  target: 'https://api.bigpost.com.au',
  changeOrigin: true,
  pathRewrite: { '^/api/bigpost': '' }
}));

export default router;
