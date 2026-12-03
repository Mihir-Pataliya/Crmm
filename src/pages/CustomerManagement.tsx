import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Building2, Eye, LoaderCircle, Mail, Pencil, Phone, Plus, Search, ShieldCheck,
  KeyRound, ToggleLeft, ToggleRight, Trash2, UserRound, X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useRole } from '../contexts/RoleContext';
import {
  canManageCustomers, filterCustomers, type Customer, type CustomerStatus,
} from '../lib/customerManagement';
import { toast } from '../lib/toast';
import { customerPortalApi } from '../lib/customerPortal';

type CustomerForm = {
  customerName: string;
  email: string;
  phone: string;
  companyName: string;
  status: CustomerStatus;
};

function createdDate(value: unknown): string {
  if (!value || typeof value !== 'object' || !('toDate' in value)) return '—';
  const date = (value as { toDate: () => Date }).toDate();
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}

export default function CustomerManagement() {
  const { role } = useRole();
  const canManage = canManageCustomers(role);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<CustomerStatus | 'all'>('all');
  const [formCustomer, setFormCustomer] = useState<Customer | null | undefined>(undefined);
  const [viewingCustomer, setViewingCustomer] = useState<Customer | null>(null);
  const [saving, setSaving] = useState(false);
  const [customerActionId, setCustomerActionId] = useState('');
  const [resettingCustomer, setResettingCustomer] = useState<Customer | null>(null);

  useEffect(() => {
    if (!canManage) return;

    const unsubscribe = onSnapshot(
      collection(db, 'customers'),
      (snapshot) => {
        setCustomers(snapshot.docs.map((customerDoc) => ({
          id: customerDoc.id,
          ...customerDoc.data(),
        } as Customer)));
        setLoading(false);
      },
      (error) => {
        console.error('[CustomerManagement] Failed to load customers:', error);
        toast.error('Unable to load customers. Check your access and try again.');
        setLoading(false);
      },
    );

    return unsubscribe;
  }, [canManage]);

  const filteredCustomers = useMemo(
    () => filterCustomers(customers, search, statusFilter),
    [customers, search, statusFilter],
  );

  const saveCustomer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || formCustomer === undefined) return;

    const formData = new FormData(event.currentTarget);
    const customer = {
      customerName: String(formData.get('customerName') || '').trim(),
      email: String(formData.get('email') || '').trim().toLowerCase(),
      phone: String(formData.get('phone') || '').trim(),
      companyName: String(formData.get('companyName') || '').trim(),
      status: String(formData.get('status') || 'active') as CustomerStatus,
    };
    const password = String(formData.get('password') || '');
    if (!customer.customerName || !customer.email || !customer.phone) {
      toast.error('Customer name, email and phone number are required.');
      return;
    }
    if (!formCustomer && (password.length < 6 || password.length > 128)) {
      toast.error('Set a customer password between 6 and 128 characters.');
      return;
    }

    setSaving(true);
    try {
      if (formCustomer) {
        await customerPortalApi(`/api/customer-accounts/${encodeURIComponent(formCustomer.id)}`, {
          method: 'PUT',
          body: JSON.stringify(customer),
        });
        toast.success('Customer updated.');
      } else {
        await customerPortalApi('/api/customer-accounts', {
          method: 'POST',
          body: JSON.stringify({
            ...customer,
            password,
          }),
        });
        toast.success('Customer and login account created.');
      }
      setFormCustomer(undefined);
    } catch (error) {
      console.error('[CustomerManagement] Failed to save customer:', error);
      toast.error(error instanceof Error ? error.message : 'Unable to save customer. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (customer: Customer) => {
    const status: CustomerStatus = customer.status === 'active' ? 'inactive' : 'active';
    setCustomerActionId(customer.id);
    try {
      await customerPortalApi(`/api/customer-accounts/${encodeURIComponent(customer.id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      toast.success(`${customer.customerName} is now ${status}.`);
    } catch (error) {
      console.error('[CustomerManagement] Failed to change customer status:', error);
      toast.error(error instanceof Error ? error.message : 'Unable to update account status.');
    } finally {
      setCustomerActionId('');
    }
  };

  const removeCustomer = async (customer: Customer) => {
    if (!window.confirm(`Permanently delete ${customer.customerName}? This cannot be undone.`)) return;
    try {
      await customerPortalApi(`/api/customer-accounts/${encodeURIComponent(customer.id)}`, {
        method: 'DELETE',
      });
      toast.success('Customer deleted.');
      if (viewingCustomer?.id === customer.id) setViewingCustomer(null);
    } catch (error) {
      console.error('[CustomerManagement] Failed to delete customer:', error);
      toast.error(error instanceof Error ? error.message : 'Unable to delete customer.');
    }
  };

  const resetCustomerPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!resettingCustomer || saving) return;
    const formData = new FormData(event.currentTarget);
    const password = String(formData.get('password') || '');
    const confirmPassword = String(formData.get('confirmPassword') || '');
    if (password.length < 6 || password.length > 128) {
      toast.error('Set a password between 6 and 128 characters.');
      return;
    }
    if (password !== confirmPassword) {
      toast.error('The passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await customerPortalApi(
        `/api/customer-accounts/${encodeURIComponent(resettingCustomer.id)}/reset-password`,
        { method: 'POST', body: JSON.stringify({ password }) },
      );
      toast.success(`Password reset for ${resettingCustomer.customerName}.`);
      setResettingCustomer(null);
    } catch (error) {
      console.error('[CustomerManagement] Failed to reset customer password:', error);
      toast.error(error instanceof Error ? error.message : 'Unable to reset customer password.');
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
          Only Admin and IT Admin accounts can access Customer Management.
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-slate-50/70">
      <div className="mx-auto max-w-[1500px] px-4 py-6 sm:px-7 sm:py-8">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-[0.16em] text-orange-600">CRM / Accounts</p>
            <h1 className="text-2xl font-black tracking-tight text-slate-900 sm:text-3xl">Customer Management</h1>
            <p className="mt-1 text-sm text-slate-500">Manage customer accounts and access status.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/customer-quote-requests"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm transition hover:border-orange-200 hover:text-orange-700"
            >
              <ShieldCheck size={16} /> Quote Requests
            </Link>
            <button
              type="button"
              onClick={() => setFormCustomer(null)}
              className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-orange-700"
            >
              <Plus size={17} /> Add Customer
            </button>
          </div>
        </div>

        <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            { label: 'Total customers', value: customers.length },
            { label: 'Active accounts', value: customers.filter((customer) => customer.status === 'active').length },
            { label: 'Inactive accounts', value: customers.filter((customer) => customer.status === 'inactive').length },
          ].map((item) => (
            <div key={item.label} className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
              <p className="text-2xl font-black text-slate-900">{item.value}</p>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{item.label}</p>
            </div>
          ))}
        </div>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:px-5">
            <label className="relative min-w-0 flex-1 sm:max-w-md">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search name, email or phone"
                aria-label="Search customers by name, email or phone"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-3 text-sm outline-none transition focus:border-orange-300 focus:ring-4 focus:ring-orange-100"
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-500">
              <span className="font-semibold">Status</span>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as CustomerStatus | 'all')}
                aria-label="Filter customers by account status"
                className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 outline-none focus:border-orange-300"
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3.5">Customer</th>
                  <th className="px-4 py-3.5">Email</th>
                  <th className="px-4 py-3.5">Phone Number</th>
                  <th className="px-4 py-3.5">Company</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5">Created Date</th>
                  <th className="px-4 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr><td colSpan={7} className="py-16 text-center text-slate-500"><LoaderCircle className="mr-2 inline animate-spin" size={18} />Loading customers…</td></tr>
                ) : filteredCustomers.length === 0 ? (
                  <tr><td colSpan={7} className="py-16 text-center text-slate-500">{customers.length ? 'No customers match your search.' : 'No customers yet. Add your first customer to get started.'}</td></tr>
                ) : filteredCustomers.map((customer) => (
                  <tr key={customer.id} className="transition hover:bg-slate-50/70">
                    <td className="px-5 py-4">
                      <button type="button" onClick={() => setViewingCustomer(customer)} className="font-bold text-slate-800 hover:text-orange-700">
                        {customer.customerName}
                      </button>
                      <p className="mt-0.5 text-xs text-slate-400">{customer.customerId}</p>
                    </td>
                    <td className="px-4 py-4 text-slate-600">{customer.email}</td>
                    <td className="px-4 py-4 text-slate-600">{customer.phone}</td>
                    <td className="px-4 py-4 text-slate-600">{customer.companyName || '—'}</td>
                    <td className="px-4 py-4">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${customer.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                        {customer.status === 'active' ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-4 py-4 text-slate-500">{createdDate(customer.createdAt)}</td>
                    <td className="px-4 py-4">
                      <div className="flex items-center justify-end gap-1">
                        <button type="button" aria-label={`View ${customer.customerName}`} title="View details" onClick={() => setViewingCustomer(customer)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"><Eye size={16} /></button>
                        <button type="button" aria-label={`Edit ${customer.customerName}`} title="Edit customer" onClick={() => setFormCustomer(customer)} className="rounded-lg p-2 text-slate-500 hover:bg-orange-50 hover:text-orange-700"><Pencil size={16} /></button>
                        <button type="button" aria-label={`${customer.status === 'active' ? 'Deactivate' : 'Activate'} ${customer.customerName}`} title={customer.status === 'active' ? 'Deactivate account' : 'Activate account'} disabled={customerActionId === customer.id} onClick={() => void changeStatus(customer)} className="rounded-lg p-2 text-slate-500 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-50">
                          {customerActionId === customer.id ? <LoaderCircle className="animate-spin" size={17} /> : customer.status === 'active' ? <ToggleRight size={17} /> : <ToggleLeft size={17} />}
                        </button>
                        <button type="button" aria-label={`Delete ${customer.customerName}`} title="Delete customer" onClick={() => void removeCustomer(customer)} className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600"><Trash2 size={16} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-slate-100 px-5 py-3 text-xs text-slate-400">
            Showing {filteredCustomers.length} of {customers.length} customers
          </div>
        </section>
      </div>

      {formCustomer !== undefined && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/45 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setFormCustomer(undefined); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="customer-form-title" className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-5">
              <div>
                <h2 id="customer-form-title" className="text-lg font-black text-slate-900">{formCustomer ? 'Edit Customer' : 'Add Customer'}</h2>
                <p className="mt-0.5 text-sm text-slate-500">Customer information and account status</p>
              </div>
              <button type="button" aria-label="Close form" disabled={saving} onClick={() => setFormCustomer(undefined)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
            </div>
            <form onSubmit={saveCustomer} className="space-y-4 px-6 py-5">
              {[
                { name: 'customerName', label: 'Customer Name', type: 'text', required: true },
                { name: 'email', label: 'Email Address', type: 'email', required: true },
                { name: 'phone', label: 'Phone Number', type: 'tel', required: true },
                { name: 'companyName', label: 'Company Name', type: 'text', required: false },
              ].map((field) => (
                <label key={field.name} className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">{field.label}{field.required && <span className="text-red-500"> *</span>}</span>
                  <input
                    name={field.name}
                    type={field.type}
                    required={field.required}
                    maxLength={field.name === 'email' ? 254 : field.name === 'phone' ? 50 : 150}
                    defaultValue={formCustomer?.[field.name as keyof CustomerForm] as string | undefined}
                    autoComplete={field.name === 'customerName' ? 'name' : field.name === 'email' ? 'email' : field.name === 'phone' ? 'tel' : 'organization'}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-orange-300 focus:ring-4 focus:ring-orange-100"
                  />
                </label>
              ))}
              {!formCustomer && (
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">Customer Password <span className="text-red-500">*</span></span>
                  <input
                    name="password"
                    type="password"
                    required
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-orange-300 focus:ring-4 focus:ring-orange-100"
                  />
                </label>
              )}
              {formCustomer && (
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">Account Status</span>
                  <select name="status" defaultValue={formCustomer.status} className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-orange-300">
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </label>
              )}
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" disabled={saving} onClick={() => setFormCustomer(undefined)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-60">
                  {saving && <LoaderCircle size={15} className="animate-spin" />}
                  {formCustomer ? 'Save Changes' : 'Add Customer'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {viewingCustomer && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/45 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setViewingCustomer(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="customer-details-title" className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-100 bg-slate-50 px-6 py-5">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-orange-100 p-3 text-orange-700"><UserRound size={20} /></div>
                <div>
                  <h2 id="customer-details-title" className="text-lg font-black text-slate-900">{viewingCustomer.customerName}</h2>
                  <p className="mt-0.5 text-xs text-slate-500">{viewingCustomer.customerId}</p>
                </div>
              </div>
              <button type="button" aria-label="Close customer details" onClick={() => setViewingCustomer(null)} className="rounded-lg p-2 text-slate-400 hover:bg-white"><X size={18} /></button>
            </div>
            <div className="space-y-4 px-6 py-5">
              <DetailRow icon={<Mail size={16} />} label="Email" value={viewingCustomer.email} />
              <DetailRow icon={<Phone size={16} />} label="Phone Number" value={viewingCustomer.phone} />
              <DetailRow icon={<Building2 size={16} />} label="Company" value={viewingCustomer.companyName || '—'} />
              <DetailRow icon={<ShieldCheck size={16} />} label="Account Status" value={viewingCustomer.status === 'active' ? 'Active' : 'Inactive'} />
              <DetailRow icon={<UserRound size={16} />} label="Created Date" value={createdDate(viewingCustomer.createdAt)} />
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
              <button
                type="button"
                disabled={customerActionId === viewingCustomer.id}
                onClick={() => {
                  setResettingCustomer(viewingCustomer);
                  setViewingCustomer(null);
                }}
                className="mr-auto inline-flex items-center gap-2 rounded-xl border border-orange-200 bg-orange-50 px-3 py-2.5 text-sm font-bold text-orange-800 hover:bg-orange-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <KeyRound size={15} />
                <span>Reset password</span>
              </button>
              <button type="button" onClick={() => { setFormCustomer(viewingCustomer); setViewingCustomer(null); }} className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-orange-700"><Pencil size={15} /> Edit customer</button>
              <button type="button" onClick={() => setViewingCustomer(null)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50">Close</button>
            </div>
          </section>
        </div>
      )}

      {resettingCustomer && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/45 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setResettingCustomer(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="customer-password-title" className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-5">
              <div>
                <h2 id="customer-password-title" className="text-lg font-black text-slate-900">Reset customer password</h2>
                <p className="mt-1 text-sm text-slate-500">{resettingCustomer.customerName}</p>
              </div>
              <button type="button" aria-label="Close password reset" disabled={saving} onClick={() => setResettingCustomer(null)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
            </div>
            <form onSubmit={resetCustomerPassword} className="space-y-4 px-6 py-5">
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">New password</span>
                <input name="password" type="password" required minLength={6} maxLength={128} autoComplete="new-password" className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-orange-300 focus:ring-4 focus:ring-orange-100" />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">Confirm new password</span>
                <input name="confirmPassword" type="password" required minLength={6} maxLength={128} autoComplete="new-password" className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-orange-300 focus:ring-4 focus:ring-orange-100" />
              </label>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" disabled={saving} onClick={() => setResettingCustomer(null)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-60">
                  {saving && <LoaderCircle size={15} className="animate-spin" />}
                  Reset password
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

function DetailRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 text-slate-400">{icon}</span>
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
        <p className="mt-0.5 break-all text-sm font-medium text-slate-800">{value}</p>
      </div>
    </div>
  );
}
