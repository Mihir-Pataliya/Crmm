import { z } from 'zod';

export const jobSchema = z.object({
  jobRef: z.string().optional().default(''),
  platform: z.string().optional().default('Loadshift'),
  shipper: z.string().optional().default(''),
  shipperContact: z.string().optional().default(''),
  carrier: z.string().optional().default('TBD'),
  carrierContact: z.string().optional().default(''),
  pickupAddress: z.string().optional().default(''),
  pickupDate: z.string().optional().default(''),
  deliveryAddress: z.string().optional().default(''),
  deliveryDate: z.string().optional().default(''),
  etaDate: z.string().optional().default(''),
  bookedDate: z.string().optional().default(''),
  goodsDescription: z.string().optional().default(''),
  weight: z.string().optional().default(''),
  status: z.enum(['pending', 'booked', 'simulated', 'booking_failed', 'in_transit', 'delivered', 'cancelled', 'escalated']).default('pending'),
  assignedTo: z.string().optional().default(''),
  assignedToId: z.string().optional().default(''),
  notes: z.string().optional().default(''),
  customerPrice: z.number().default(0),
  carrierCost: z.number().default(0),
  profit: z.number().default(0),
  trackingNumber: z.string().optional().default(''),
  trackingLink: z.string().optional().default(''),
  portalLink: z.string().optional().default(''),
  pickupDateColor: z.string().nullable().optional(),
  etaDateColor: z.string().nullable().optional(),
});

export const contactSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  email: z.string().email('Invalid email address').optional().or(z.literal('')),
  phone: z.string().optional(),
  company: z.string().optional(),
  companyId: z.string().optional(),
  role: z.string().optional(),
  type: z.enum(['carrier', 'client', 'lead', 'contact']).default('contact'),
  contactType: z.string().optional(),
  notes: z.string().optional(),
  status: z.string().optional(),
  leadStage: z.string().optional(),
  rating: z.string().nullable().optional(),
  reviewNotes: z.string().optional(),
  userId: z.string().optional(), // Owner of the contact
});

export const companyNumberSchema = z.object({
  id: z.string().optional(),
  label: z.string().min(1, 'Label is required'),
  number: z.string().min(1, 'Phone number is required'),
  isPrimary: z.boolean().optional().default(false),
  notes: z.string().optional().default('')
});

export const companySchema = z.object({
  name: z.string().min(1, 'Company name is required'),
  domain: z.string().optional().default(''),
  website: z.string().optional().default(''),
  phone: z.string().optional().default(''),
  phoneNumbers: z.array(companyNumberSchema).optional().default([]),
  email: z.string().email('Invalid email address').optional().or(z.literal('')),
  companyOwner: z.string().optional().default('No owner'),
  companyOwnerId: z.string().optional().default(''),
  industry: z.string().optional().default(''),
  city: z.string().optional().default(''),
  state: z.string().optional().default(''),
  postalCode: z.string().optional().default(''),
  streetAddress: z.string().optional().default(''),
  country: z.string().optional().default('Australia'),
  lifecycleStage: z.string().default('Lead'),
  leadStatus: z.string().default('New'),
  rating: z.string().nullable().optional(),
  reviewNotes: z.string().optional().default(''),
  description: z.string().optional().default(''),
  notes: z.string().optional().default(''),
  contactIds: z.array(z.string()).optional().default([]),
  annualRevenue: z.string().optional().default(''),
  abn: z.string().optional().default(''),
  userId: z.string().optional(),
  createdBy: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  lastContactedAt: z.string().nullable().optional()
});

export type CompanyNumber = z.infer<typeof companyNumberSchema>;
export type Company = z.infer<typeof companySchema> & { id?: string };

