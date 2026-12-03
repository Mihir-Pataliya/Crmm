import { useEffect, useMemo, useState } from 'react';
import { Building2, CircleDollarSign, Filter, LoaderCircle, Save, Search, ShieldCheck } from 'lucide-react';
import {
  collection, doc, getDoc, onSnapshot, runTransaction, serverTimestamp,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useRole } from '../contexts/RoleContext';
import {
  canManageCustomers, type Customer,
} from '../lib/customerManagement';
import {
  carrierServiceCatalogItem,
  findLegacyServiceMargin,
  findSavedServiceMargin,
  flattenSavedCarrierMargins,
  mergeCarrierServiceCatalog,
  parseSavedCarrierMargins,
  serviceMarginKey,
  type CarrierServiceCatalogItem,
  type SavedCarrierMargins,
} from '../lib/customerCarrierMargins';
import { backfillCarrierServiceMasterFromHistory } from '../services/carrierServiceMaster';
import type { LiveQuoteSearchRecord } from '../services/liveQuoteSearchHistory';
import { toast } from '../lib/toast';

type CustomerOption = Pick<Customer, 'id' | 'customerId' | 'customerName' | 'email' | 'status'>;
type MarginChange = { service: CarrierServiceCatalogItem; percentage: number | null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export default function CustomerMarginSettings() {
  const { role } = useRole();
  const canManage = canManageCustomers(role);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [sharedCatalog, setSharedCatalog] = useState<CarrierServiceCatalogItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [serviceSearch, setServiceSearch] = useState('');
  const [serviceFilter, setServiceFilter] = useState<'all' | 'saved' | 'not_set'>('all');
  const [savedMargins, setSavedMargins] = useState<SavedCarrierMargins>({});
  const [marginValues, setMarginValues] = useState<Record<string, string>>({});
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customersLoading, setCustomersLoading] = useState(true);

  useEffect(() => {
    if (!canManage) return;
    return onSnapshot(
      collection(db, 'customers'),
      (snapshot) => {
        setCustomers(snapshot.docs.map((customerDoc) => {
          const data = customerDoc.data();
          return {
            id: customerDoc.id,
            customerId: typeof data.customerId === 'string' ? data.customerId : customerDoc.id,
            customerName: typeof data.customerName === 'string' ? data.customerName : 'Unnamed customer',
            email: typeof data.email === 'string' ? data.email : '',
            status: data.status === 'inactive' ? 'inactive' : 'active',
          };
        }));
        setCustomersLoading(false);
      },
      (error) => {
        console.error('[CustomerMarginSettings] Failed to load customers:', error);
        toast.error('Unable to load customers.');
        setCustomersLoading(false);
      },
    );
  }, [canManage]);

  useEffect(() => {
    if (!canManage) return;
    return onSnapshot(
      collection(db, 'live_quote_searches'),
      (snapshot) => {
        const searches = snapshot.docChanges()
          .filter((change) => change.type === 'added' || change.type === 'modified')
          .flatMap((change) => {
            const data = change.doc.data();
            if (!Array.isArray(data.quotes) || !isRecord(data.pickup) || !isRecord(data.delivery)) return [];
            return [{
              id: change.doc.id,
              record: data as Omit<LiveQuoteSearchRecord, 'id'>,
            }];
          });
        void backfillCarrierServiceMasterFromHistory(searches)
          .then(() => setHistoryError(''))
          .catch((error) => {
            console.error('[CustomerMarginSettings] Failed to backfill the carrier service master:', error);
            setHistoryError('Some saved Live Quoting history could not be added to the carrier service master.');
            toast.error('Unable to discover all services from saved Live Quoting history.');
          })
          .finally(() => setHistoryLoading(false));
      },
      (error) => {
        console.error('[CustomerMarginSettings] Failed to load saved Live Quoting history:', error);
        setHistoryError('Unable to load saved Live Quoting history. Check your connection and permissions.');
        toast.error('Unable to load saved Live Quoting history.');
        setHistoryLoading(false);
      },
    );
  }, [canManage]);

  useEffect(() => {
    if (!canManage) return;
    return onSnapshot(
      collection(db, 'carrier_service_catalog'),
      (snapshot) => {
        setSharedCatalog(snapshot.docs.flatMap((serviceDoc) => {
          const item = carrierServiceCatalogItem(serviceDoc.data());
          return item ? [item] : [];
        }));
        setCatalogLoading(false);
      },
      (error) => {
        console.error('[CustomerMarginSettings] Failed to load the carrier service catalog:', error);
        setCatalogError('Unable to load the carrier service catalog from Firestore.');
        toast.error('Unable to load the carrier service catalog.');
        setCatalogLoading(false);
      },
    );
  }, [canManage]);

  useEffect(() => {
    if (!canManage || !selectedCustomerId) return;
    let active = true;
    getDoc(doc(db, 'customer_margin_settings', selectedCustomerId))
      .then((snapshot) => {
        if (!active) return;
        const margins = snapshot.exists() ? parseSavedCarrierMargins(snapshot.data().services) : {};
        setSavedMargins(margins);
        setMarginValues({});
        setSettingsLoading(false);
      })
      .catch((error) => {
        if (!active) return;
        console.error('[CustomerMarginSettings] Failed to load saved margins:', error);
        toast.error('Unable to load this customer’s saved margins.');
        setSettingsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [canManage, selectedCustomerId]);

  const catalogServices = useMemo(() => {
    return mergeCarrierServiceCatalog([
      ...flattenSavedCarrierMargins(savedMargins),
      ...sharedCatalog,
    ]).sort((a, b) =>
      a.providerName.localeCompare(b.providerName) ||
      a.carrierName.localeCompare(b.carrierName) ||
      a.serviceName.localeCompare(b.serviceName)
    );
  }, [savedMargins, sharedCatalog]);

  const providerGroups = useMemo(() => {
    const groups = new Map<string, {
      providerId: string;
      providerName: string;
      carriers: Map<string, { carrierId: string; carrierName: string; services: CarrierServiceCatalogItem[] }>;
    }>();
    for (const service of catalogServices) {
      const group = groups.get(service.providerId) || {
        providerId: service.providerId,
        providerName: service.providerName,
        carriers: new Map(),
      };
      const carrier = group.carriers.get(service.carrierId) || {
        carrierId: service.carrierId,
        carrierName: service.carrierName,
        services: [],
      };
      carrier.services.push(service);
      group.carriers.set(service.carrierId, carrier);
      groups.set(service.providerId, group);
    }
    return Array.from(groups.values())
      .map((group) => ({
        ...group,
        carriers: Array.from(group.carriers.values()).sort((a, b) => a.carrierName.localeCompare(b.carrierName)),
      }))
      .sort((a, b) => a.providerName.localeCompare(b.providerName));
  }, [catalogServices]);

  const selectedCustomer = customers.find((customer) => customer.customerId === selectedCustomerId);
  const savedValues = useMemo(() => Object.fromEntries(
    catalogServices.flatMap((service) => {
      const saved = findSavedServiceMargin(service, savedMargins, catalogServices);
      return saved ? [[serviceMarginKey(service), String(saved.marginPercentage)]] : [];
    }),
  ), [catalogServices, savedMargins]);

  const filteredProviderGroups = useMemo(() => {
    const term = serviceSearch.trim().toLocaleLowerCase();
    return providerGroups.flatMap((provider) => {
      const carriers = provider.carriers.flatMap((carrier) => {
        const services = carrier.services.filter((service) => {
          const saved = Boolean(findSavedServiceMargin(service, savedMargins, catalogServices));
          const matchesFilter = serviceFilter === 'all' ||
            (serviceFilter === 'saved' ? saved : !saved);
          const searchable = [
            provider.providerName, provider.providerId, carrier.carrierName, carrier.carrierId,
            service.serviceName, service.serviceId,
          ].join(' ').toLocaleLowerCase();
          return matchesFilter && (!term || searchable.includes(term));
        });
        return services.length ? [{ ...carrier, services }] : [];
      });
      return carriers.length ? [{ ...provider, carriers }] : [];
    });
  }, [catalogServices, providerGroups, savedMargins, serviceFilter, serviceSearch]);

  const handleCustomerChange = (customerId: string) => {
    setSelectedCustomerId(customerId);
    setSavedMargins({});
    setMarginValues({});
    setSettingsLoading(Boolean(customerId));
  };

  const saveMargins = async () => {
    if (!selectedCustomer || saving || settingsLoading) return;

    const changes: MarginChange[] = [];
    for (const service of catalogServices) {
      const key = serviceMarginKey(service);
      const current = (Object.prototype.hasOwnProperty.call(marginValues, key)
        ? marginValues[key]
        : savedValues[key] || '').trim();
      const initial = savedValues[key] || '';
      if (current === initial) continue;
      if (!current) {
        changes.push({ service, percentage: null });
        continue;
      }

      const percentage = Number(current);
      if (!Number.isFinite(percentage) || percentage < 0) {
        toast.error(`Enter a valid non-negative percentage for ${service.serviceName}.`);
        return;
      }
      changes.push({ service, percentage });
    }

    if (!changes.length) {
      toast.success('Margins are already up to date.');
      return;
    }

    setSaving(true);
    try {
      const settingsRef = doc(db, 'customer_margin_settings', selectedCustomer.customerId);
      const updatedMargins = await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(settingsRef);
        const rawServices = snapshot.exists() ? snapshot.data().services : {};
        const services: Record<string, Record<string, unknown>> = Object.fromEntries(
          Object.entries(isRecord(rawServices) ? rawServices : {}).map(([providerId, value]) => [
            providerId,
            isRecord(value) ? { ...value } : {},
          ]),
        );
        const existingMargins = parseSavedCarrierMargins(services);

        for (const change of changes) {
          const { providerId } = change.service;
          const providerServices = services[providerId] || {};
          const legacyMargin = findLegacyServiceMargin(change.service, existingMargins, catalogServices);
          if (legacyMargin?.legacyStorageKey) {
            delete providerServices[legacyMargin.legacyStorageKey];
          }

          const key = serviceMarginKey(change.service);
          if (change.percentage === null) {
            delete providerServices[key];
            if (!Object.keys(providerServices).length) delete services[providerId];
            continue;
          }
          providerServices[key] = {
            providerId: change.service.providerId,
            providerName: change.service.providerName,
            carrierId: change.service.carrierId,
            carrierName: change.service.carrierName,
            serviceId: change.service.serviceId,
            serviceName: change.service.serviceName,
            marginPercentage: change.percentage,
          };
          services[providerId] = providerServices;
        }

        transaction.set(settingsRef, {
          customerId: selectedCustomer.customerId,
          services,
          updatedAt: serverTimestamp(),
        });
        return parseSavedCarrierMargins(services);
      });

      setSavedMargins(updatedMargins);
      setMarginValues({});
      toast.success(`Margins saved for ${selectedCustomer.customerName}.`);
    } catch (error) {
      console.error('[CustomerMarginSettings] Failed to save customer margins:', error);
      toast.error('Unable to save margins. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  if (!canManage) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
        <ShieldCheck size={42} className="mb-4 text-amber-500" />
        <h1 className="text-xl font-bold text-slate-800">Admin access required</h1>
        <p className="mt-2 max-w-md text-sm text-slate-500">
          Only Admin and IT Admin accounts can view or manage customer carrier margins.
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-slate-50/70">
      <div className="mx-auto max-w-[1300px] px-4 py-6 sm:px-7 sm:py-8">
        <div className="mb-7">
          <p className="mb-1 text-xs font-bold uppercase tracking-[0.16em] text-orange-600">CRM / Customer accounts</p>
          <h1 className="text-2xl font-black tracking-tight text-slate-900 sm:text-3xl">Customer Carrier Margins</h1>
          <p className="mt-1 text-sm text-slate-500">Set a separate margin for each carrier service and customer.</p>
        </div>

        <section className="mb-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <label className="block max-w-xl">
            <span className="mb-2 block text-sm font-bold text-slate-700">Customer</span>
            <select
              value={selectedCustomerId}
              onChange={(event) => handleCustomerChange(event.target.value)}
              aria-label="Select customer for carrier margin settings"
              disabled={customersLoading || saving}
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-800 outline-none focus:border-orange-300 focus:ring-4 focus:ring-orange-100"
            >
              <option value="">{customersLoading ? 'Loading customers…' : 'Select a customer'}</option>
              {customers.map((customer) => (
                <option key={customer.customerId} value={customer.customerId}>
                  {customer.customerName} · {customer.customerId}{customer.status === 'inactive' ? ' (Inactive)' : ''}
                </option>
              ))}
            </select>
          </label>
          {selectedCustomer && (
            <p className="mt-3 text-xs text-slate-500">
              Settings are saved specifically for <span className="font-bold text-slate-700">{selectedCustomer.customerName}</span> ({selectedCustomer.customerId}).
            </p>
          )}
        </section>

        {selectedCustomerId && (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
              <div>
                <h2 className="flex items-center gap-2 text-base font-black text-slate-900">
                  <CircleDollarSign size={19} className="text-orange-600" /> Carrier services
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Existing saved Live Quoting results and newly saved services appear here automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void saveMargins()}
                disabled={saving || settingsLoading || catalogLoading}
                className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
                {saving ? 'Saving…' : 'Save Margins'}
              </button>
            </div>

            {catalogError && (
              <p role="alert" className="border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-800 sm:px-6">
                {catalogError}
              </p>
            )}
            {historyError && (
              <p role="alert" className="border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-800 sm:px-6">
                {historyError}
              </p>
            )}

            {settingsLoading || catalogLoading || historyLoading ? (
              <div className="flex items-center justify-center gap-2 px-5 py-16 text-sm text-slate-500">
                <LoaderCircle size={18} className="animate-spin" /> Loading customer margins and discovered services…
              </div>
            ) : catalogServices.length ? (
              <>
                <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:px-6">
                  <label className="relative flex-1">
                    <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      value={serviceSearch}
                      onChange={(event) => setServiceSearch(event.target.value)}
                      placeholder="Search providers, carriers, services, or IDs"
                      aria-label="Search carrier services"
                      className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-orange-300 focus:ring-4 focus:ring-orange-100"
                    />
                  </label>
                  <label className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm text-slate-600">
                    <Filter size={15} className="text-slate-400" />
                    <select
                      value={serviceFilter}
                      onChange={(event) => setServiceFilter(event.target.value as typeof serviceFilter)}
                      aria-label="Filter services by margin status"
                      className="bg-transparent py-2.5 outline-none"
                    >
                      <option value="all">All services</option>
                      <option value="saved">Saved margins</option>
                      <option value="not_set">Not set</option>
                    </select>
                  </label>
                </div>
                {filteredProviderGroups.length ? (
                  <div className="space-y-3 p-4 sm:p-5">
                    {filteredProviderGroups.map((provider, providerIndex) => (
                      <details key={provider.providerId} open={providerIndex === 0} className="group rounded-xl border border-slate-200">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3.5 hover:bg-slate-100">
                          <span className="flex min-w-0 items-center gap-3">
                            <span className="rounded-lg bg-white p-2 text-slate-500 shadow-sm"><Building2 size={17} /></span>
                            <span className="truncate text-sm font-bold text-slate-800">{provider.providerName}</span>
                            <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                              {provider.carriers.reduce((count, carrier) => count + carrier.services.length, 0)} services
                            </span>
                          </span>
                          <span aria-hidden="true" className="text-slate-400 transition group-open:rotate-180">⌄</span>
                        </summary>
                        <div className="space-y-2 p-3 sm:p-4">
                          {provider.carriers.map((carrier, carrierIndex) => (
                            <details key={carrier.carrierId} open={providerIndex === 0 && carrierIndex === 0} className="group/carrier rounded-lg border border-slate-100">
                              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 bg-white px-3 py-3 hover:bg-slate-50">
                                <span className="min-w-0 truncate text-sm font-semibold text-slate-700">{carrier.carrierName}</span>
                                <span className="shrink-0 rounded-full bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                                  {carrier.services.length} {carrier.services.length === 1 ? 'service' : 'services'}
                                </span>
                              </summary>
                              <div className="divide-y divide-slate-100 px-3">
                                {carrier.services.map((service) => {
                                  const key = serviceMarginKey(service);
                                  const saved = findSavedServiceMargin(service, savedMargins, catalogServices);
                                  return (
                                    <div key={key} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                                      <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <p className="truncate text-sm font-semibold text-slate-800">{service.serviceName}</p>
                                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${saved ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                                            {saved ? 'Saved' : 'Not Set'}
                                          </span>
                                          {service.identityStatus === 'ambiguous' && (
                                            <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">Review identity</span>
                                          )}
                                        </div>
                                        <p className="mt-0.5 truncate text-[11px] text-slate-400">
                                          Carrier: {service.carrierId} · Service: {service.serviceId} · {service.identityMethod.replace(/_/g, ' ')}
                                        </p>
                                      </div>
                                      <label className="flex shrink-0 items-center gap-2">
                                        <span className="text-xs font-semibold text-slate-500">Margin</span>
                                        <span className="relative">
                                          <input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            inputMode="decimal"
                                            aria-label={`${provider.providerName} ${carrier.carrierName} ${service.serviceName} margin percentage`}
                                            placeholder="Not set"
                                            value={marginValues[key] ?? (saved ? String(saved.marginPercentage) : '')}
                                            onChange={(event) => setMarginValues((current) => ({
                                              ...current,
                                              [key]: event.target.value,
                                            }))}
                                            className="w-28 rounded-lg border border-slate-200 py-2 pl-3 pr-7 text-right text-sm font-bold text-slate-800 outline-none focus:border-orange-300 focus:ring-4 focus:ring-orange-100"
                                          />
                                          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span>
                                        </span>
                                      </label>
                                    </div>
                                  );
                                })}
                              </div>
                            </details>
                          ))}
                        </div>
                      </details>
                    ))}
                  </div>
                ) : (
                  <p className="px-6 py-12 text-center text-sm text-slate-500">No services match these filters.</p>
                )}
              </>
            ) : (
              <div className="px-6 py-14 text-center">
                <Building2 size={30} className="mx-auto mb-3 text-slate-300" />
                <h3 className="font-bold text-slate-700">No carrier services discovered yet</h3>
                <p className="mx-auto mt-1 max-w-lg text-sm text-slate-500">
                  No services were found in saved Live Quoting results yet.
                </p>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
