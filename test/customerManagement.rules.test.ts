import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where,
} from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const emulatorAddress = process.env.FIRESTORE_EMULATOR_HOST;
const rulesDescribe = emulatorAddress ? describe : describe.skip;
let testEnv: RulesTestEnvironment;

const customerData = () => ({
  customerId: 'CUST-TEST-001',
  customerName: 'Test Customer',
  email: 'test@example.com',
  phone: '0412345678',
  companyName: 'Test Company',
  status: 'active',
  authUid: 'customer-user',
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
});

rulesDescribe('customer Firestore permissions', () => {
  beforeAll(async () => {
    const [host, port] = (emulatorAddress as string).split(':');
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-growthcrm-local',
      firestore: {
        host,
        port: Number(port),
        rules: readFileSync(fileURLToPath(new URL('../firestore.rules', import.meta.url)), 'utf8'),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      await Promise.all([
        setDoc(doc(adminDb, 'users/admin-user'), { role: 'admin' }),
        setDoc(doc(adminDb, 'users/it-admin-user'), { role: 'it_admin' }),
        setDoc(doc(adminDb, 'users/employee-user'), { role: 'sales_rep' }),
        setDoc(doc(adminDb, 'users/customer-user'), { role: 'customer' }),
        setDoc(doc(adminDb, 'customers/private-customer'), customerData()),
        setDoc(doc(adminDb, 'quotes/private-quote'), { userId: 'customer-user' }),
        setDoc(doc(adminDb, 'freight_jobs/private-shipment'), { userId: 'customer-user' }),
        setDoc(doc(adminDb, 'live_quote_searches/admin-search'), {
          userId: 'admin-user',
          quotes: [{ carrier: 'Apex Express', service: 'Express' }],
        }),
        setDoc(doc(adminDb, 'live_quote_searches/employee-search'), {
          userId: 'employee-user',
          quotes: [{ carrier: 'CRL General', service: 'General' }],
        }),
        setDoc(doc(adminDb, 'customer_quote_requests/own-request'), {
          userId: 'customer-user',
          customerId: 'CUST-TEST-001',
          customerDocId: 'private-customer',
          customerName: 'Test Customer',
          customerEmail: 'test@example.com',
          shipment: { pickup: { suburb: 'Sydney' }, delivery: { suburb: 'Melbourne' }, items: [] },
          selectedQuote: { carrier: 'Carrier', service: 'Express', priceInc: 123 },
          status: 'new',
          adminNotes: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
        setDoc(doc(adminDb, 'customer_quote_requests/other-request'), {
          userId: 'another-customer-user',
          status: 'new',
        }),
        setDoc(doc(adminDb, 'customer_quote_tokens/private-token'), {
          uid: 'customer-user',
          originalCarrierPrice: 100,
          marginPercentage: 20,
        }),
      ]);
    });
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  it('lets Admin create, view, edit and delete customer records', async () => {
    const db = testEnv.authenticatedContext('admin-user').firestore();
    const customerRef = doc(db, 'customers/new-customer');

    await assertSucceeds(setDoc(customerRef, customerData()));
    const created = await assertSucceeds(getDoc(customerRef));
    expect(created.data()?.customerId).toBe('CUST-TEST-001');

    await assertSucceeds(updateDoc(customerRef, {
      customerName: 'Updated Customer',
      updatedAt: serverTimestamp(),
    }));
    const updated = await assertSucceeds(getDoc(customerRef));
    expect(updated.data()?.customerName).toBe('Updated Customer');

    await assertSucceeds(deleteDoc(customerRef));
    expect((await assertSucceeds(getDoc(customerRef))).exists()).toBe(false);
  });

  it('lets IT Admin manage customer records', async () => {
    const db = testEnv.authenticatedContext('it-admin-user').firestore();
    const customers = await assertSucceeds(getDocs(collection(db, 'customers')));
    expect(customers.size).toBe(1);
    await assertSucceeds(updateDoc(doc(db, 'customers/private-customer'), {
      status: 'inactive',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(db, 'customer_margin_settings', 'CUST-IT-ADMIN'), {
      customerId: 'CUST-IT-ADMIN',
      services: {},
      updatedAt: serverTimestamp(),
    }));
  });

  it('lets customers read only their own quote requests while hiding quote tokens', async () => {
    const customerDb = testEnv.authenticatedContext('customer-user').firestore();
    const ownRequest = await assertSucceeds(getDoc(doc(customerDb, 'customer_quote_requests/own-request')));
    expect(ownRequest.data()?.selectedQuote.priceInc).toBe(123);
    await assertFails(getDoc(doc(customerDb, 'customer_quote_requests/other-request')));
    await assertFails(getDoc(doc(customerDb, 'customer_quote_tokens/private-token')));
    await assertFails(setDoc(doc(customerDb, 'customer_quote_requests/client-created'), {
      userId: 'customer-user',
      status: 'new',
    }));

    const adminDb = testEnv.authenticatedContext('admin-user').firestore();
    await assertSucceeds(updateDoc(doc(adminDb, 'customer_quote_requests/own-request'), {
      status: 'reviewing',
      adminNotes: 'Contact customer',
      updatedAt: serverTimestamp(),
    }));
    for (const status of ['pending', 'confirmed', 'rejected', 'completed']) {
      await assertSucceeds(updateDoc(doc(adminDb, 'customer_quote_requests/own-request'), {
        status,
        updatedAt: serverTimestamp(),
      }));
    }

    const ownRequests = await assertSucceeds(getDocs(query(
      collection(customerDb, 'customer_quote_requests'),
      where('userId', '==', 'customer-user'),
    )));
    expect(ownRequests.size).toBe(1);
  });

  it('does not let a user create their own customer-role profile', async () => {
    const selfDb = testEnv.authenticatedContext('self-created-customer', {
      email: 'customer@example.com',
    }).firestore();
    await assertFails(setDoc(doc(selfDb, 'users/self-created-customer'), {
      uid: 'self-created-customer',
      email: 'customer@example.com',
      role: 'customer',
      customerId: 'CUST-TEST-001',
      customerDocId: 'private-customer',
      status: 'active',
    }));
  });

  it('lets Admin and IT Admin discover all saved quote services while employees see only their own history', async () => {
    const adminDb = testEnv.authenticatedContext('admin-user').firestore();
    const adminHistory = await assertSucceeds(getDocs(collection(adminDb, 'live_quote_searches')));
    expect(adminHistory.size).toBe(2);

    const itAdminDb = testEnv.authenticatedContext('it-admin-user').firestore();
    const itAdminHistory = await assertSucceeds(getDocs(collection(itAdminDb, 'live_quote_searches')));
    expect(itAdminHistory.size).toBe(2);

    const employeeDb = testEnv.authenticatedContext('employee-user').firestore();
    await assertFails(getDocs(collection(employeeDb, 'live_quote_searches')));
    const ownHistory = await assertSucceeds(getDocs(query(
      collection(employeeDb, 'live_quote_searches'),
      where('userId', '==', 'employee-user'),
    )));
    expect(ownHistory.size).toBe(1);
  });

  it('saves and reloads independent service margins for multiple customers', async () => {
    const db = testEnv.authenticatedContext('admin-user').firestore();
    const jayRef = doc(db, 'customer_margin_settings', 'CUST-JAY');
    const luvRef = doc(db, 'customer_margin_settings', 'CUST-LUV');
    const jayServices = {
      oneworld: {
        crl_general: {
          carrierId: 'oneworld',
          carrierName: 'One World',
          serviceId: 'crl_general',
          serviceName: 'CRL General',
          marginPercentage: 20,
        },
        northline_general: {
          carrierId: 'oneworld',
          carrierName: 'One World',
          serviceId: 'northline_general',
          serviceName: 'Northline Distribution General',
          marginPercentage: 25,
        },
      },
      apex: {
        apex_express: {
          carrierId: 'apex',
          carrierName: 'Apex Transport',
          serviceId: 'apex_express',
          serviceName: 'Apex Express',
          marginPercentage: 10,
        },
      },
    };

    await assertSucceeds(setDoc(jayRef, {
      customerId: 'CUST-JAY',
      services: jayServices,
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(luvRef, {
      customerId: 'CUST-LUV',
      services: {
        oneworld: {
          crl_general: {
            ...jayServices.oneworld.crl_general,
            marginPercentage: 35,
          },
        },
      },
      updatedAt: serverTimestamp(),
    }));

    const jayLoaded = await assertSucceeds(getDoc(jayRef));
    const luvLoaded = await assertSucceeds(getDoc(luvRef));
    expect(jayLoaded.data()?.services.oneworld.crl_general.marginPercentage).toBe(20);
    expect(jayLoaded.data()?.services.oneworld.northline_general.marginPercentage).toBe(25);
    expect(jayLoaded.data()?.services.apex.apex_express.marginPercentage).toBe(10);
    expect(luvLoaded.data()?.services.oneworld.crl_general.marginPercentage).toBe(35);

    await assertSucceeds(updateDoc(jayRef, {
      services: {
        ...jayServices,
        oneworld: {
          ...jayServices.oneworld,
          crl_general: {
            ...jayServices.oneworld.crl_general,
            marginPercentage: 22,
          },
        },
      },
      updatedAt: serverTimestamp(),
    }));
    const jayUpdated = await assertSucceeds(getDoc(jayRef));
    expect(jayUpdated.data()?.services.oneworld.crl_general.marginPercentage).toBe(22);
    expect(jayUpdated.data()?.services.oneworld.northline_general.marginPercentage).toBe(25);
    expect(jayUpdated.data()?.services.apex.apex_express.marginPercentage).toBe(10);
    expect((await assertSucceeds(getDoc(luvRef))).data()?.services.oneworld.crl_general.marginPercentage).toBe(35);
  });

  it('denies employees all customer reads and writes', async () => {
    const db = testEnv.authenticatedContext('employee-user').firestore();
    await assertFails(getDocs(collection(db, 'customers')));
    await assertFails(getDoc(doc(db, 'customers/private-customer')));
    await assertFails(getDoc(doc(db, 'quotes/private-quote')));
    await assertFails(getDoc(doc(db, 'freight_jobs/private-shipment')));
    await assertFails(setDoc(doc(db, 'customers/employee-customer'), customerData()));
    await assertFails(updateDoc(doc(db, 'customers/private-customer'), {
      status: 'inactive',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(deleteDoc(doc(db, 'customers/private-customer')));
    await assertFails(getDoc(doc(db, 'customer_margin_settings/CUST-JAY')));
    await assertFails(setDoc(doc(db, 'customer_margin_settings/CUST-JAY'), {
      customerId: 'CUST-JAY',
      services: {},
      updatedAt: serverTimestamp(),
    }));
  });

  it('keeps carrier master writes admin-only while allowing internal employees to read identities', async () => {
    const employeeDb = testEnv.authenticatedContext('employee-user').firestore();
    const serviceRef = doc(employeeDb, 'carrier_service_catalog/carrier-service-key');
    const service = {
      providerId: 'provider-id',
      providerName: 'Provider',
      carrierId: 'carrier-id',
      carrierName: 'Carrier',
      serviceId: 'service-id',
      serviceName: 'Service',
      identityMethod: 'name_composite',
      identityStatus: 'identified',
      discoveryStatus: 'discovered',
      firstDiscoveredAt: '2026-11-26T00:00:00.000Z',
      lastSuccessfulDiscoveryAt: '2026-11-26T00:00:00.000Z',
      discoveredRoutes: [],
      updatedAt: serverTimestamp(),
    };
    await assertFails(setDoc(serviceRef, service));

    const adminDb = testEnv.authenticatedContext('admin-user').firestore();
    await assertSucceeds(setDoc(doc(adminDb, serviceRef.path), service));
    expect((await assertSucceeds(getDoc(doc(adminDb, serviceRef.path)))).exists()).toBe(true);
    expect((await assertSucceeds(getDoc(serviceRef))).exists()).toBe(true);
    await assertFails(updateDoc(serviceRef, { serviceName: 'Altered Service' }));

    const customerDb = testEnv.authenticatedContext('customer-user').firestore();
    await assertFails(getDoc(doc(customerDb, serviceRef.path)));
    await assertFails(setDoc(doc(customerDb, 'carrier_service_catalog/customer-service'), service));
  });

  it('restricts carrier discovery history to Admin and IT Admin', async () => {
    const discovery = {
      sourceSearchId: 'search-1',
      sourceUserId: 'employee-user',
      discoveredBy: 'employee-user',
      serviceKey: '["provider","carrier","service"]',
      providerId: 'provider',
      carrierId: 'carrier',
      serviceId: 'service',
      route: {
        key: 'route-key',
        label: 'Melbourne → Sydney',
        pickup: { suburb: 'Melbourne', state: 'VIC', postcode: '3000' },
        delivery: { suburb: 'Sydney', state: 'NSW', postcode: '2000' },
      },
      discoveredAt: '2026-11-26T00:00:00.000Z',
      updatedAt: serverTimestamp(),
    };
    const adminDb = testEnv.authenticatedContext('admin-user').firestore();
    const adminRef = doc(adminDb, 'carrier_service_discoveries/search-service');
    await assertSucceeds(setDoc(adminRef, discovery));
    await assertSucceeds(getDoc(adminRef));

    const employeeDb = testEnv.authenticatedContext('employee-user').firestore();
    await assertFails(getDoc(doc(employeeDb, adminRef.path)));
    await assertFails(setDoc(doc(employeeDb, 'carrier_service_discoveries/forged'), discovery));
  });

  it('denies customer accounts the internal CRM while allowing their own role lookup', async () => {
    const db = testEnv.authenticatedContext('customer-user').firestore();
    const ownProfile = await assertSucceeds(getDoc(doc(db, 'users/customer-user')));
    expect(ownProfile.data()?.role).toBe('customer');
    await assertFails(getDocs(collection(db, 'customers')));
    await assertFails(getDoc(doc(db, 'customer_margin_settings/CUST-JAY')));
    await assertFails(getDocs(collection(db, 'contacts')));
  });
});
