import { describe, it, expect } from 'vitest';
import {
  FarlowTransportClient,
  farlowPortalConfig,
  normalizeFarlowPortalQuote,
  normalizeFarlowPortalResult,
  toMeters
} from '../server/integrations/farlowTransportQuote.js';

describe('Farlow Transport TransVirtual Integration', () => {
  describe('toMeters dimension normalizer', () => {
    it('converts centimeters to meters (> 10 to <= 1000)', () => {
      expect(toMeters(120)).toBe(1.2);
      expect(toMeters(150)).toBe(1.5);
      expect(toMeters('180')).toBe(1.8);
      expect(toMeters(240)).toBe(2.4);
    });

    it('converts millimeters to meters (> 1000)', () => {
      expect(toMeters(1200)).toBe(1.2);
      expect(toMeters(1500)).toBe(1.5);
      expect(toMeters('2400')).toBe(2.4);
    });

    it('preserves meters (<= 10)', () => {
      expect(toMeters(1.2)).toBe(1.2);
      expect(toMeters(2.4)).toBe(2.4);
      expect(toMeters(0.8)).toBe(0.8);
    });

    it('uses fallback on invalid or negative input', () => {
      expect(toMeters(null, 1.2)).toBe(1.2);
      expect(toMeters(undefined, 1.5)).toBe(1.5);
      expect(toMeters(-10, 1.2)).toBe(1.2);
      expect(toMeters('invalid', 1.0)).toBe(1.0);
    });
  });

  describe('farlowPortalConfig', () => {
    it('should fall back to defaults when options or environment variables are not provided', () => {
      const config = farlowPortalConfig();
      expect(config.baseUrl).toBe('https://portal.transvirtual.com');
      expect(config.username).toBe('@humefreight');
      expect(config.password).toBe('Welcome123');
      expect(config.customer).toBe('Hume Freight');
    });

    it('should respect custom override options', () => {
      const config = farlowPortalConfig({
        baseUrl: 'https://custom.transvirtual.com',
        username: 'custom_user',
        password: 'custom_password',
        customer: 'Custom Customer'
      });
      expect(config.baseUrl).toBe('https://custom.transvirtual.com');
      expect(config.username).toBe('custom_user');
      expect(config.password).toBe('custom_password');
      expect(config.customer).toBe('Custom Customer');
    });
  });

  describe('FarlowTransportClient construction', () => {
    it('should initialize with Farlow Transport carrierLabel and pre-configured client/user IDs', () => {
      const client = new FarlowTransportClient();
      expect(client.carrierLabel).toBe('Farlow Transport');
      expect(client.lockCredentials).toBe(true);
      expect(client.idClient).toBe('609676');
      expect(client.idUser).toBe('3911712');
      expect(client.username).toBe('@humefreight');
      expect(client.password).toBe('Welcome123');
      expect(client.customer).toBe('Hume Freight');
    });
  });

  describe('HTML Price Parsing', () => {
    const sampleHtml = `
      <table class="table PriceList PriceListFlatRate rowClickThrough" id="Table_PortalFinanceRateServicePriceList_PriceList">
        <tbody>
          <tr>
            <td class="childSectionPriceDetail"><i class="fa fa-plus"></i></td>
            <td>Standard<br/><small>Next Business Day, eta:17/09/2026</small> </td>
            <td>$95.00ex<br/><small>Standard</small></td>
            <td><input type="hidden" value="NONE" class='priceServiceLevelSelectAgent' /></td>
          </tr>
          <tr style='display:none;'>
            <td colspan="4">
              <div class="childSection" style='display:none;'>
                <div class="well">
                  <div>
                    <table class='table GridPrice GridPrice' id='Table_PortalConsignmentConsignmentPriceByCustomer_GridPrice'>
                      <tbody>
                        <tr>
                          <td class="Title">Base Price</td>
                          <td class="Price">$75.00</td>
                        </tr>
                        <tr>
                          <td class="Title">Fuel Levy 26.67%</td>
                          <td class="Price">$20.00</td>
                        </tr>
                        <tr>
                          <td class="Title">GST</td>
                          <td class="Price">$9.50</td>
                        </tr>
                      </tbody>
                      <tfoot>
                        <tr>
                          <td class="Title"></td>
                          <td class="Price">$104.50</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    `;

    it('should parse service, price ex, price inc, and ETA dates accurately from TransVirtual HTML', () => {
      const client = new FarlowTransportClient();
      const parsed = client.parseQuoteHtml(sampleHtml, { Pickup_Date: '16/09/2026' });

      expect(parsed.success).toBe(true);
      expect(parsed.quotes.length).toBe(1);
      const quote = parsed.quotes[0];
      expect(quote.service).toBe('Standard');
      expect(quote.price_ex).toBe(95.00);
      expect(quote.price_inc).toBe(104.50);
      expect(quote.eta).toContain('Next Business Day');
      expect(quote.delivery_date).toBe('17/09/2026');
      expect(quote.pickup_date).toBe('16/09/2026');
    });

    it('should return error when no price table is found or an alert is returned', () => {
      const client = new FarlowTransportClient();
      const errorHtml = `
        <div class="alert alert-danger">
          We do not service this area. Please contact us on 07 31376132 if you have any questions.
        </div>
      `;
      const parsed = client.parseQuoteHtml(errorHtml, {});
      expect(parsed.success).toBe(false);
      expect(parsed.error).toContain('We do not service this area');
    });
  });

  describe('normalizeFarlowPortalQuote and normalizeFarlowPortalResult', () => {
    it('should normalize carrier and service names properly', () => {
      const rawQuote = {
        carrier: 'Apex Transport Standard',
        service: 'Standard',
        price_ex: 95.00,
        price_inc: 104.50,
        evidence: 'Apex quote info'
      };

      const normalized = normalizeFarlowPortalQuote(rawQuote);
      expect(normalized.portal).toBe('farlow');
      expect(normalized.carrier).toBe('Farlow Transport Standard');
      expect(normalized.service).toBe('Standard');
      expect(normalized.price_source).toBe('Farlow Transport TransVirtual Portal');
      expect(normalized.evidence).toContain('Farlow Transport');
    });

    it('should handle failure result with fallback message', () => {
      const failed = normalizeFarlowPortalResult({ status: 'no_quote' });
      expect(failed.status).toBe('no_quote');
      expect(failed.portal).toBe('farlow');
      expect(failed.message).toBe('Farlow Transport returned no quote.');
      expect(failed.quotes).toEqual([]);
    });

    it('should extract top quote onto root result object on success', () => {
      const successResult = {
        status: 'success',
        quotes: [
          {
            carrier: 'Farlow Transport Standard',
            service: 'Standard',
            price_ex: 95.00,
            price_inc: 104.50,
            evidence: 'Service: Standard'
          }
        ]
      };

      const normalized = normalizeFarlowPortalResult(successResult);
      expect(normalized.status).toBe('success');
      expect(normalized.portal).toBe('farlow');
      expect(normalized.carrier).toBe('Farlow Transport Standard');
      expect(normalized.price_ex).toBe(95.00);
      expect(normalized.price_inc).toBe(104.50);
    });
  });
});
