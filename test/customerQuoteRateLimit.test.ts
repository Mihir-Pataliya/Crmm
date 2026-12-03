import express from 'express';
import { describe, expect, it } from 'vitest';
import { customerQuoteRateLimiter } from '../server/customerQuoteRateLimit.js';

describe('customer quote search rate limit', () => {
  it('limits each customer and provider independently without removing the limit', async () => {
    const app = express();
    app.use((req, _res, next) => {
      Object.assign(req, { uid: req.header('x-test-customer') || 'customer-default' });
      next();
    });
    app.use(customerQuoteRateLimiter);
    app.use((_req, res) => res.json({ success: true }));

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => {
      const listeningServer = app.listen(0, () => resolve(listeningServer));
      listeningServer.once('error', reject);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('The test server did not start on a TCP port.');
    }

    try {
      const url = `http://127.0.0.1:${address.port}`;
      const request = (path: string, customer: string) => fetch(`${url}${path}`, {
        headers: { 'x-test-customer': customer },
      });

      for (let index = 0; index < 30; index += 1) {
        expect((await request('/quote/apex', 'customer-limit-test')).status).toBe(200);
      }
      const limited = await request('/quote/apex', 'customer-limit-test');
      expect(limited.status).toBe(429);
      expect(await limited.json()).toMatchObject({
        error: 'Too many quote searches. Please try again later.',
      });

      expect((await request('/quote/owc', 'customer-limit-test')).status).toBe(200);
      expect((await request('/quote/apex', 'another-customer')).status).toBe(200);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  });
});
