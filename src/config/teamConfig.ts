import type { UserRole } from '../contexts/RoleContext';

export interface TeamConfigEntry {
  role: UserRole;
  assignedNumber: string;
  name: string;
}

// Single canonical company fallback line for the client. Mirrors the server's
// COMPANY_FALLBACK_NUMBER (TWILIO_PHONE_NUMBER env, default +61361635013).
// Use this instead of scattering number literals across components.
export const COMPANY_FALLBACK_NUMBER = '+61361635013';

export const TEAM_CONFIG: Record<string, TeamConfigEntry> = {
  'admin@humefreight.com.au': {
    role: 'admin',
    assignedNumber: '+61361635013',
    name: 'Admin'
  },
  'operations@humefreight.com.au': {
    role: 'support_agent',
    assignedNumber: '+61468008008',
    name: 'Sam'
  },
  'bookings@humefreight.com.au': {
    role: 'team_lead',
    assignedNumber: '+61468008308',
    name: 'Bookings'
  },
  'sales@humefreight.com.au': {
    role: 'sales_rep',
    assignedNumber: '+61482086541',
    name: 'Carwyn'
  },
  'natasha@humefreight.com.au': {
    role: 'sales_rep',
    assignedNumber: '+61468086400',
    name: 'Natasha'
  },
  'foram@humefreight.com.au': {
    role: 'sales_rep',
    assignedNumber: '+61485078008',
    name: 'Foram'
  },
  'meshwa@humefreight.com.au': {
    role: 'sales_rep',
    assignedNumber: '+61495108008',
    name: 'Meshwa'
  },
  'vishwakarmaankur128@gmail.com': {
    role: 'admin',
    assignedNumber: '+61361635013',
    name: 'Admin'
  }
};
