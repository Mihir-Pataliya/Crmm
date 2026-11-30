import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { BookNowAction } from '../src/components/quotes/BookNowAction';
import OneWorldBookingPage from '../src/pages/OneWorldBookingPage';

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'local-test-user', displayName: 'Local Test User' } })
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('One World Book Now UI', () => {
  it('shows the test-only OWC action locally instead of the manual booking flow', () => {
    vi.stubGlobal('window', { location: { hostname: 'localhost' } });

    const markup = renderToStaticMarkup(createElement(MemoryRouter, null,
      createElement(BookNowAction, {
        quote: {
          provider: 'One World Courier',
          serviceName: 'Road',
          CarrierServiceId: 'service-test'
        },
        shipment: {
          originSuburb: 'MELBOURNE',
          originState: 'VIC',
          originPostcode: '3000',
          destSuburb: 'BRISBANE',
          destState: 'QLD',
          destPostcode: '4000',
          reference: 'LOCAL-OWC-TEST'
        },
        items: [{ qty: 1, type: 'Carton', weight: 10, length: 10, width: 10, height: 10 }],
        quoteIdentity: 'local-test-quote'
      })
    ));

    expect(markup).toContain('Book Now');
    expect(markup).not.toContain('Manual carrier booking required');
    expect(markup).not.toContain('aria-modal="true"');
  });

  it('uses the safe mock default without inferring mode from hostname', () => {
    vi.stubGlobal('window', { location: { hostname: 'uwegrow.com.au' } });

    const markup = renderToStaticMarkup(createElement(MemoryRouter, null,
      createElement(BookNowAction, {
        quote: { provider: 'One World Courier' },
        shipment: {},
        items: [],
        quoteIdentity: 'remote-quote'
      })
    ));

    expect(markup).toContain('Book Now');
    expect(markup).toContain('TEST MODE');
  });

  it('renders the selected quote on a standalone route and restores saved form progress', () => {
    const selectedDetails = {
      quote: { provider: 'One World Courier', serviceName: 'Road', CarrierServiceId: '713' },
      shipment: {
        reference: 'LOCAL-OWC-TEST',
        originCompany: 'Original Sender',
        originSuburb: 'MELBOURNE',
        originState: 'VIC',
        originPostcode: '3000',
        destSuburb: 'BRISBANE',
        destState: 'QLD',
        destPostcode: '4000'
      },
      items: [{ qty: 1, type: 'Carton', weight: 10, length: 10, width: 10, height: 10 }],
      quoteIdentity: 'route-test-quote'
    };
    const savedProgress = {
      form: {
        customerRef: 'LOCAL-OWC-TEST',
        pickupCompany: 'Restored Sender Co',
        pickupFirstName: 'Alex',
        pickupLastName: 'User',
        pickupPhone: '0400000000',
        pickupAddress1: '1 Saved Street',
        pickupCity: 'MELBOURNE',
        pickupState: 'VIC',
        pickupPostcode: '3000',
        pickupAddressType: 'Commercial',
        pickupTailLift: 'No',
        deliveryCompany: 'Receiver Co',
        deliveryFirstName: 'Sam',
        deliveryLastName: 'User',
        deliveryPhone: '0400000001',
        deliveryAddress1: '2 Saved Street',
        deliveryCity: 'BRISBANE',
        deliveryState: 'QLD',
        deliveryPostcode: '4000',
        deliveryAddressType: 'Commercial',
        deliveryTailLift: 'No',
        collectionFromTime: '2026-11-30T09:00',
        collectionUntilTime: '2026-11-30T17:00',
        description: 'Saved shipment',
        carrierServiceId: '713',
        bookingPackageType: 'NonDocuments',
        currency: 'AUD',
        warranty: '0',
        dangerousGoods: 'false',
        carbonNeutral: 'false',
        paperless: 'false',
        allDuties: 'false',
        incoterms: '',
        declaredValue: ''
      },
      packages: [{
        id: 'package-1',
        type: 'Carton',
        quantity: '1',
        weight: '10',
        length: '10',
        width: '10',
        height: '10',
        options: [],
        nonStackable: false
      }],
      scenario: 'success',
      realConfirmed: false,
      step: 0
    };
    const progressKey = 'owc-booking-draft:v1:local-test-user:route-test-quote';
    const getItem = vi.fn((key: string) => key === progressKey ? JSON.stringify(savedProgress) : null);
    vi.stubGlobal('window', {
      location: { hostname: 'localhost' },
      sessionStorage: { getItem, setItem: vi.fn() }
    });

    const markup = renderToStaticMarkup(createElement(MemoryRouter, {
      initialEntries: [{
        pathname: '/one-world-booking',
        state: selectedDetails
      }]
    },
    createElement(Routes, null,
      createElement(Route, { path: '/one-world-booking', element: createElement(OneWorldBookingPage) })
    )));

    expect(markup).toContain('min-h-[100dvh]');
    expect(markup).toContain('aria-label="Back to previous page"');
    expect(markup).toContain('value="Restored Sender Co"');
    expect(markup).toContain('One World Booking');
    expect(markup).not.toContain('aria-modal="true"');
    expect(getItem).toHaveBeenCalledWith(progressKey);
  });
});
