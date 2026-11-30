export interface Deal {
  id: string;
  name: string;
  amount: number;
  stage: string;
  closeDate: string;
  contactId?: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  companyId?: string;
  companyName?: string;
  ownerName: string;
  ownerAvatar: string;
  createdAt: string;
  userId?: string;
  origin?: string;
  destination?: string;
  freightType?: string;
  pipelineId?: string;
  currency?: string;
  labels?: string[];
  nextActivityDate?: string;
  archived?: boolean;
  archivedAt?: string;
  notes?: string;
}

export const PIPELINE_STAGES = [
  'Appointment Scheduled',
  'Qualified to Buy',
  'Presentation Scheduled',
  'Decision Maker Bought-In',
  'Contract Sent',
  'Closed Won'
] as const;

export interface DealPipeline {
  id: string;
  name: string;
  stages: string[];
}

export const DEAL_PIPELINES: DealPipeline[] = [
  {
    id: 'freight',
    name: 'Freight pipeline',
    stages: [...PIPELINE_STAGES],
  },
  {
    id: 'sales',
    name: 'Sales pipeline',
    stages: [
      'Qualified',
      'Demo Scheduled',
      'Demo Completed',
      'Proposal Made',
      'Negotiations',
      'Contract Signed',
    ],
  },
];

export const DEAL_LABELS = [
  'Hot',
  'Warm',
  'Cold',
  'New Business',
  'Renewal',
  'Follow-up',
] as const;

export const DEFAULT_PIPELINE_ID = 'freight';
export const DEFAULT_CURRENCY = 'AUD';

export function pipelineOf(deal: Deal): DealPipeline {
  return (
    DEAL_PIPELINES.find((p) => p.id === (deal.pipelineId || DEFAULT_PIPELINE_ID)) ||
    DEAL_PIPELINES[0]
  );
}

export interface Candidate {
  id: string;
  name: string;
  role: string;
  email: string;
  stage: string;
  source: string;
  ownerName: string;
  ownerAvatar: string;
  createdAt: string;
  userId: string;
}

export const RECRUITMENT_STAGES = [
  'Applied',
  'Screening',
  'Interview',
  'Offer Extended',
  'Hired',
  'Rejected'
] as const;
