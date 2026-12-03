import { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, Building2, CircleCheck, LoaderCircle, Search, ShieldCheck } from 'lucide-react';
import { collection, onSnapshot } from 'firebase/firestore';
import { Link } from 'react-router-dom';
import { db } from '../lib/firebase';
import { canManageCustomers } from '../lib/customerManagement';
import { serviceMarginKey } from '../lib/customerCarrierMargins';
import { backfillCarrierServiceMasterFromHistory, carrierServiceMasterEntry, type CarrierServiceMasterEntry } from '../services/carrierServiceMaster';
import type { LiveQuoteSearchRecord } from '../services/liveQuoteSearchHistory';
import { useRole } from '../contexts/RoleContext';
import { toast } from '../lib/toast';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function displayDate(value: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

export default function CarrierServiceMaster() {
  const { role } = useRole();
  const canManage = canManageCustomers(role);
  const [services, setServices] = useState<CarrierServiceMasterEntry[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [search, setSearch] = useState('');
  const [identityFilter, setIdentityFilter] = useState<'all' | 'review' | 'identified'>('all');

  useEffect(() => {
    if (!canManage) return;
    return onSnapshot(
      collection(db, 'carrier_service_catalog'),
      (snapshot) => {
        setServices(snapshot.docs.flatMap((serviceDoc) => {
          const entry = carrierServiceMasterEntry(serviceDoc.data());
          return entry ? [entry] : [];
        }));
        setCatalogError('');
        setCatalogLoading(false);
      },
      (loadError) => {
        console.error('[CarrierServiceMaster] Failed to load the carrier service master:', loadError);
        setCatalogError('Unable to load the carrier service master from Firestore.');
        toast.error('Unable to load the carrier service master.');
        setCatalogLoading(false);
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
            const record = change.doc.data();
            if (!Array.isArray(record.quotes) || !isRecord(record.pickup) || !isRecord(record.delivery)) return [];
            return [{
              id: change.doc.id,
              record: record as Omit<LiveQuoteSearchRecord, 'id'>,
            }];
          });
        void backfillCarrierServiceMasterFromHistory(searches)
          .then(() => setHistoryError(''))
          .catch((backfillError) => {
            console.error('[CarrierServiceMaster] Failed to backfill saved Live Quoting history:', backfillError);
            setHistoryError('Some saved Live Quoting searches could not be added to the master. Check permissions and connection, then refresh.');
            toast.error('Unable to discover all services from saved Live Quoting history.');
          })
          .finally(() => setHistoryLoading(false));
      },
      (loadError) => {
        console.error('[CarrierServiceMaster] Failed to load saved Live Quoting history:', loadError);
        setHistoryError('Unable to load saved Live Quoting history for catalog backfill.');
        toast.error('Unable to load saved Live Quoting history.');
        setHistoryLoading(false);
      },
    );
  }, [canManage]);

  const stats = useMemo(() => ({
    providers: new Set(services.map((service) => service.providerId)).size,
    carriers: new Set(services.map((service) => JSON.stringify([service.providerId, service.carrierId]))).size,
    services: new Set(services.map(serviceMarginKey)).size,
    routes: new Set(services.flatMap((service) => service.discoveredRoutes.map((route) => route.key))).size,
    review: services.filter((service) => service.identityStatus === 'ambiguous').length,
  }), [services]);

  const groups = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    const providers = new Map<string, {
      providerId: string;
      providerName: string;
      carriers: Map<string, { carrierId: string; carrierName: string; services: CarrierServiceMasterEntry[] }>;
    }>();
    for (const service of services) {
      if (identityFilter === 'review' && service.identityStatus !== 'ambiguous') continue;
      if (identityFilter === 'identified' && service.identityStatus === 'ambiguous') continue;
      const searchable = [
        service.providerId, service.providerName, service.carrierId, service.carrierName,
        service.serviceId, service.serviceName,
        ...service.discoveredRoutes.map((route) => route.label),
      ].join(' ').toLocaleLowerCase();
      if (term && !searchable.includes(term)) continue;

      const provider = providers.get(service.providerId) || {
        providerId: service.providerId,
        providerName: service.providerName,
        carriers: new Map(),
      };
      const carrier = provider.carriers.get(service.carrierId) || {
        carrierId: service.carrierId,
        carrierName: service.carrierName,
        services: [],
      };
      carrier.services.push(service);
      provider.carriers.set(service.carrierId, carrier);
      providers.set(service.providerId, provider);
    }

    return Array.from(providers.values())
      .map((provider) => ({
        ...provider,
        carriers: Array.from(provider.carriers.values())
          .map((carrier) => ({
            ...carrier,
            services: carrier.services.sort((a, b) => a.serviceName.localeCompare(b.serviceName)),
          }))
          .sort((a, b) => a.carrierName.localeCompare(b.carrierName)),
      }))
      .sort((a, b) => a.providerName.localeCompare(b.providerName));
  }, [identityFilter, search, services]);

  if (!canManage) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
        <ShieldCheck size={42} className="mb-4 text-amber-500" />
        <h1 className="text-xl font-bold text-slate-800">Admin access required</h1>
        <p className="mt-2 max-w-md text-sm text-slate-500">
          Only Admin and IT Admin accounts can view the Carrier &amp; Service Master.
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-slate-50/70">
      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-7 sm:py-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-[0.16em] text-orange-600">CRM / Carrier data</p>
            <h1 className="text-2xl font-black tracking-tight text-slate-900 sm:text-3xl">Carrier &amp; Service Master</h1>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">
              A provider-aware catalog populated only by actual services returned in saved Live Quoting results.
            </p>
          </div>
          <Link
            to="/customer-margins"
            className="rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-orange-700"
          >
            Configure Customer Margins
          </Link>
        </div>

        <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            { label: 'Providers', value: stats.providers, icon: Building2 },
            { label: 'Provider / carrier pairs', value: stats.carriers, icon: Building2 },
            { label: 'Unique service identities', value: stats.services, icon: CircleCheck },
            { label: 'Routes observed', value: stats.routes, icon: Activity },
            { label: 'Identities needing review', value: stats.review, icon: AlertTriangle },
          ].map(({ label, value, icon: Icon }) => (
            <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">{label}</span>
                <Icon size={16} className="text-slate-400" />
              </div>
              <p className="mt-2 text-2xl font-black text-slate-900">{value}</p>
            </div>
          ))}
        </div>

        {catalogError && <p role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">{catalogError}</p>}
        {historyError && <p role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">{historyError}</p>}

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:px-5">
            <label className="relative flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search providers, carriers, services, IDs, or routes"
                aria-label="Search carrier and service master"
                className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-orange-300 focus:ring-4 focus:ring-orange-100"
              />
            </label>
            <select
              value={identityFilter}
              onChange={(event) => setIdentityFilter(event.target.value as typeof identityFilter)}
              aria-label="Filter by identity status"
              className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-600 outline-none focus:border-orange-300"
            >
              <option value="all">All identities</option>
              <option value="review">Needs review</option>
              <option value="identified">Identified</option>
            </select>
          </div>

          {catalogLoading || historyLoading ? (
            <div className="flex items-center justify-center gap-2 px-5 py-16 text-sm text-slate-500">
              <LoaderCircle size={18} className="animate-spin" /> Loading catalog and backfilling saved quote history…
            </div>
          ) : groups.length ? (
            <div className="space-y-3 p-4 sm:p-5">
              {groups.map((provider, providerIndex) => (
                <details key={provider.providerId} open={providerIndex === 0} className="group rounded-xl border border-slate-200">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3.5 hover:bg-slate-100">
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="rounded-lg bg-white p-2 text-slate-500 shadow-sm"><Building2 size={17} /></span>
                      <span className="truncate text-sm font-bold text-slate-800">{provider.providerName}</span>
                      <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-500">{provider.providerId}</span>
                    </span>
                    <span className="text-xs font-semibold text-slate-500">
                      {provider.carriers.reduce((count, carrier) => count + carrier.services.length, 0)} services
                    </span>
                  </summary>
                  <div className="space-y-2 p-3 sm:p-4">
                    {provider.carriers.map((carrier, carrierIndex) => (
                      <details key={carrier.carrierId} open={providerIndex === 0 && carrierIndex === 0} className="group/carrier rounded-lg border border-slate-100">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 bg-white px-3 py-3 hover:bg-slate-50">
                          <span className="font-semibold text-sm text-slate-700">{carrier.carrierName}</span>
                          <span className="text-xs text-slate-400">{carrier.carrierId} · {carrier.services.length} services</span>
                        </summary>
                        <div className="divide-y divide-slate-100 px-3">
                          {carrier.services.map((service) => (
                            <article key={serviceMarginKey(service)} className="py-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-sm font-bold text-slate-800">{service.serviceName}</p>
                                {service.identityStatus === 'ambiguous' ? (
                                  <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">Needs review</span>
                                ) : (
                                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Identified</span>
                                )}
                              </div>
                              <p className="mt-1 text-[11px] text-slate-500">
                                Service ID: {service.serviceId} · Identity: {service.identityMethod.replace(/_/g, ' ')} · First discovered: {displayDate(service.firstDiscoveredAt)} · Last successful: {displayDate(service.lastSuccessfulDiscoveryAt)}
                              </p>
                              {service.ambiguityReason && <p className="mt-1 text-xs text-rose-700">{service.ambiguityReason}</p>}
                              {service.discoveredRoutes.length > 0 && (
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {service.discoveredRoutes.map((route) => (
                                    <span key={route.key} className="rounded-full bg-slate-100 px-2 py-1 text-[10px] text-slate-600">
                                      {route.label || 'Route not specified'}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </article>
                          ))}
                        </div>
                      </details>
                    ))}
                  </div>
                </details>
              ))}
            </div>
          ) : services.length ? (
            <p className="px-6 py-12 text-center text-sm text-slate-500">No services match these filters.</p>
          ) : (
            <div className="px-6 py-14 text-center">
              <Building2 size={30} className="mx-auto mb-3 text-slate-300" />
              <h2 className="font-bold text-slate-700">No carrier services discovered yet</h2>
              <p className="mx-auto mt-1 max-w-xl text-sm text-slate-500">
                Only services actually returned by Live Quoting are included. A provider with no saved successful quote has no fabricated service entry.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
