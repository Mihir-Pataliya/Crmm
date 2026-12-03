import { describe, expect, it } from 'vitest';
import {
  canAccessInternalCRM,
  canManageCustomers,
  filterCustomers,
  type Customer,
} from '../src/lib/customerManagement';

const customers: Customer[] = [
  {
    id: 'one',
    customerId: 'CUST-ONE',
    customerName: 'Jay Trading',
    email: 'jay@example.com',
    phone: '0412345678',
    companyName: 'Jay Trading',
    status: 'active',
  },
  {
    id: 'two',
    customerId: 'CUST-TWO',
    customerName: 'Luv Logistics',
    email: 'luv@example.com',
    phone: '0498765432',
    companyName: '',
    status: 'inactive',
  },
];

describe('customer management access', () => {
  it('grants management only to Admin and IT Admin', () => {
    expect(canManageCustomers('admin')).toBe(true);
    expect(canManageCustomers('it_admin')).toBe(true);
    expect(canManageCustomers('sales_rep')).toBe(false);
    expect(canManageCustomers('team_lead')).toBe(false);
    expect(canManageCustomers('support_agent')).toBe(false);
    expect(canManageCustomers('viewer')).toBe(false);
    expect(canManageCustomers('customer')).toBe(false);
    expect(canManageCustomers(null)).toBe(false);
    expect(canAccessInternalCRM('admin')).toBe(true);
    expect(canAccessInternalCRM('customer')).toBe(false);
    expect(canAccessInternalCRM(null)).toBe(false);
  });
});

describe('customer filtering', () => {
  it.each([
    ['name', 'jay trading', 'one'],
    ['email', 'LUV@EXAMPLE.COM', 'two'],
    ['phone', '12345678', 'one'],
  ])('searches by %s case-insensitively', (_field, query, expectedId) => {
    expect(filterCustomers(customers, query, 'all').map((customer) => customer.id)).toEqual([expectedId]);
  });

  it('combines status and search filters', () => {
    expect(filterCustomers(customers, 'example.com', 'active').map((customer) => customer.id)).toEqual(['one']);
    expect(filterCustomers(customers, 'not found', 'all')).toEqual([]);
  });
});
