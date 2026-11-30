import { describe, it, expect } from 'vitest';
import {
  BlackTransportClient,
  blacksPortalConfig,
  normalizeBlacksPortalQuote,
  normalizeBlacksPortalResult,
  toMeters
} from '../server/integrations/blackTransportQuote.js';

describe('Black Transport TransVirtual Integration', () => {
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
  describe('blacksPortalConfig', () => {
    it('should fall back to defaults when options or environment variables are not provided', () => {
      const config = blacksPortalConfig();
      expect(config.baseUrl).toBe('https://portal.transvirtual.com');
      expect(config.username).toBe('CBT002044@blackstransport');
      expect(config.password).toBe('BT8377#2481');
      expect(config.customer).toBe('Hume Freight');
    });

    it('should respect custom override options', () => {
      const config = blacksPortalConfig({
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

  describe('BlackTransportClient construction', () => {
    it('should initialize with Black Transport carrierLabel and pre-configured client/user IDs', () => {
      const client = new BlackTransportClient();
      expect(client.carrierLabel).toBe('Black Transport');
      expect(client.lockCredentials).toBe(true);
      expect(client.idClient).toBe('517499');
      expect(client.idUser).toBe('3913862');
    });
  });

  describe('HTML Price Parsing', () => {
    const sampleHtml = `
      <table class="table PriceList PriceListFlatRate   rowClickThrough" id="Table_PortalFinanceRateServicePriceList_PriceList">
        <tbody>
          <tr>
            <td class="childSectionPriceDetail"><i class="fa fa-plus"></i></td>
            <td>Standard - CPK<br/><small>3-5 Business Days, eta:23/09/2026</small> </td>
            <td>$51.70ex<br/><small>POA</small></td>
            <td><input type="hidden" value="NONE" class='priceServiceLevelSelectAgent' /></td>
          </tr>
          <tr style='display:none;'>
            <td colspan="4">
              <div class="childSection" style='display:none;'>
                <div class="well">
                  <div>
                    <table class='table GridPrice GridPrice  ' id='Table_PortalConsignmentConsignmentPriceByCustomer_GridPrice'>
                      <tbody>
                        <tr>
                          <td class="Title" >Base Price</td>
                          <td class="Price" >$38.18</td>
                        </tr>
                        <tr>
                          <td class="Title" >Fuel Levy 35.4%</td>
                          <td class="Price" >$13.52</td>
                        </tr>
                        <tr>
                          <td class="Title" >GST</td>
                          <td class="Price" >$5.17</td>
                        </tr>
                      </tbody>
                      <tfoot>
                        <tr>
                          <td class="Title" ></td>
                          <td class="Price" >$56.87</td>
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
      const client = new BlackTransportClient();
      const parsed = client.parseQuoteHtml(sampleHtml, { Pickup_Date: '16/09/2026' });

      expect(parsed.success).toBe(true);
      expect(parsed.quotes.length).toBe(1);
      const quote = parsed.quotes[0];
      expect(quote.service).toBe('Standard - CPK');
      expect(quote.price_ex).toBe(51.70);
      expect(quote.price_inc).toBe(56.87);
      expect(quote.eta).toContain('3-5 Business Days');
      expect(quote.delivery_date).toBe('23/09/2026');
      expect(quote.pickup_date).toBe('16/09/2026');
    });

    it('should parse contract rate with fuel levy and GST breakdown accurately', () => {
      const contractHtml = `
        <table class="table PriceList PriceListFlatRate rowClickThrough" id="Table_PortalFinanceRateServicePriceList_PriceList">
          <tbody>
            <tr>
              <td class="childSectionPriceDetail"><i class="fa fa-plus"></i></td>
              <td>Standard - CPK<br/><small>3-5 Business Days, eta:23/09/2026</small> </td>
              <td>$403.98ex<br/><small>POA</small></td>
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
                            <td class="Price">$298.36</td>
                          </tr>
                          <tr>
                            <td class="Title">Fuel Levy 35.4%</td>
                            <td class="Price">$105.62</td>
                          </tr>
                          <tr>
                            <td class="Title">GST</td>
                            <td class="Price">$40.40</td>
                          </tr>
                        </tbody>
                        <tfoot>
                          <tr>
                            <td class="Title"></td>
                            <td class="Price">$444.38</td>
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
      const client = new BlackTransportClient();
      const parsed = client.parseQuoteHtml(contractHtml, { Pickup_Date: '16/09/2026' });

      expect(parsed.success).toBe(true);
      expect(parsed.quotes.length).toBe(1);
      const quote = parsed.quotes[0];
      expect(quote.service).toBe('Standard - CPK');
      expect(quote.price_ex).toBe(403.98);
      expect(quote.price_inc).toBe(444.38);
      expect(quote.evidence).toContain('PriceEx: $403.98');
      expect(quote.evidence).toContain('PriceInc: $444.38');
    });

    it('should return error when no price table is found or an alert is returned', () => {
      const client = new BlackTransportClient();
      const errorHtml = `
        <div class="alert alert-danger">
          No price found for the selected route.
        </div>
      `;
      const parsed = client.parseQuoteHtml(errorHtml, {});
      expect(parsed.success).toBe(false);
      expect(parsed.error).toContain('No price found');
    });
  });

  describe('normalizeBlacksPortalQuote and normalizeBlacksPortalResult', () => {
    it('should normalize carrier and service names properly', () => {
      const rawQuote = {
        carrier: 'Apex Transport Standard - CPK',
        service: 'Standard - CPK',
        price_ex: 51.70,
        price_inc: 56.87,
        evidence: 'Apex quote info'
      };

      const normalized = normalizeBlacksPortalQuote(rawQuote);
      expect(normalized.portal).toBe('blacks');
      expect(normalized.carrier).toBe('Black Transport Standard - CPK');
      expect(normalized.service).toBe('Standard - CPK');
      expect(normalized.price_source).toBe('Black Transport TransVirtual Portal');
      expect(normalized.evidence).toContain('Black Transport');
    });

    it('should handle failure result with fallback message', () => {
      const failed = normalizeBlacksPortalResult({ status: 'no_quote' });
      expect(failed.status).toBe('no_quote');
      expect(failed.portal).toBe('blacks');
      expect(failed.message).toBe('Black Transport returned no quote.');
      expect(failed.quotes).toEqual([]);
    });

    it('should extract top quote onto root result object on success', () => {
      const successResult = {
        status: 'success',
        quotes: [
          {
            carrier: 'Black Transport Standard - CPK',
            service: 'Standard - CPK',
            price_ex: 51.70,
            price_inc: 56.87,
            evidence: 'Service: Standard - CPK'
          }
        ]
      };

      const normalized = normalizeBlacksPortalResult(successResult);
      expect(normalized.status).toBe('success');
      expect(normalized.portal).toBe('blacks');
      expect(normalized.carrier).toBe('Black Transport Standard - CPK');
      expect(normalized.price_ex).toBe(51.70);
      expect(normalized.price_inc).toBe(56.87);
    });
  });
});
