import type { UserRole } from '../contexts/RoleContext';

export type CustomerStatus = 'active' | 'inactive';

export interface Customer {
  id: string;
  customerId: string;
  customerName: string;
  email: string;
  phone: string;
  companyName: string;
  status: CustomerStatus;
  authUid?: string;
  createdAt?: unknown;
}

export const CUSTOMER_MANAGER_ROLES: UserRole[] = ['admin', 'it_admin'];

const INTERNAL_CRM_ROLES: readonly string[] = [
  'admin', 'it_admin', 'team_lead', 'sales_rep', 'support_agent', 'viewer',
];

export function canManageCustomers(role: string | null): boolean {
  return role === 'admin' || role === 'it_admin';
}

export function canAccessInternalCRM(role: string | null): boolean {
  return role !== null && INTERNAL_CRM_ROLES.includes(role);
}

export function filterCustomers(
  customers: Customer[],
  search: string,
  status: CustomerStatus | 'all',
): Customer[] {
  const searchTerm = search.trim().toLowerCase();

  return customers.filter((customer) => {
    const matchesStatus = status === 'all' || customer.status === status;
    const matchesSearch = !searchTerm || [
      customer.customerName,
      customer.email,
      customer.phone,
    ].some((value) => value.toLowerCase().includes(searchTerm));

    return matchesStatus && matchesSearch;
  });
}
