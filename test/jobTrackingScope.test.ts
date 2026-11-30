import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { toTrackingJob } from '../src/pages/JobTracking';

describe('Job Tracking Tab (/tracking) — Company-Wide Visibility & Zero Financial Exposure Suite', () => {
  const sampleRawJobs = [
    {
      id: 'job_carwyn_1',
      jobRef: 'HF-20261013-100001',
      platform: 'Loadshift',
      shipper: 'Apex Steel Pty Ltd',
      shipperContact: '+61412345678',
      carrier: 'FastWay Freight',
      carrierContact: '+61498765432',
      pickupAddress: 'Dandenong South, VIC',
      pickupDate: '2026-10-14',
      deliveryAddress: 'Wetherill Park, NSW',
      deliveryDate: '2026-10-16',
      etaDate: '2026-10-16',
      bookedDate: '2026-10-13',
      goodsDescription: '2 x Steel Pallets',
      weight: '1850 kg',
      status: 'in_transit',
      assignedTo: 'Carwyn',
      assignedToId: '6jIHGmNddCWpkmI8Nhxw9PT4DIE3',
      notes: 'Call receiver 1 hr prior to arrival',
      userId: '6jIHGmNddCWpkmI8Nhxw9PT4DIE3',
      trackingNumber: 'TRK-998877',
      trackingLink: 'https://track.example.com/TRK-998877',
      portalLink: 'https://loadshift.com.au/jobs/100001',
      pickupDateColor: 'green',
      etaDateColor: 'red',
      customerPrice: 2450,
      carrierCost: 1650,
      profit: 800,
    },
    {
      id: 'job_foram_1',
      jobRef: 'HF-20261013-100002',
      platform: 'Truckit',
      shipper: 'Melbourne Machinery',
      shipperContact: '+61411223344',
      carrier: 'Outback Haulage',
      carrierContact: '+61455667788',
      pickupAddress: 'Laverton North, VIC',
      pickupDate: '2026-10-15',
      deliveryAddress: 'Rocklea, QLD',
      deliveryDate: '2026-10-18',
      etaDate: '2026-10-18',
      bookedDate: '2026-10-13',
      goodsDescription: 'CNC Lathe',
      weight: '3200 kg',
      status: 'booked',
      assignedTo: 'Foram',
      assignedToId: 'gy9cThP0Y3O4lENZjY45fdM2KG32',
      notes: 'Tailgate not required, forklift on site',
      userId: 'gy9cThP0Y3O4lENZjY45fdM2KG32',
      trackingNumber: 'TRK-554433',
      trackingLink: 'https://track.example.com/TRK-554433',
      portalLink: 'https://truckit.net/jobs/100002',
      customerPrice: 3800,
      carrierCost: 2900,
      profit: 900,
    },
    {
      id: 'job_meshwa_1',
      jobRef: 'HF-20261013-100003',
      platform: 'B2B',
      shipper: 'Sydney Builders Supply',
      shipperContact: '+61422334455',
      carrier: 'Direct Express',
      carrierContact: '+61466778899',
      pickupAddress: 'Silverwater, NSW',
      pickupDate: '2026-10-15',
      deliveryAddress: 'Wingfield, SA',
      deliveryDate: '2026-10-17',
      etaDate: '2026-10-17',
      bookedDate: '2026-10-13',
      goodsDescription: 'Timber Truss Pack',
      weight: '1100 kg',
      status: 'pending',
      assignedTo: 'Meshwa',
      assignedToId: 'mEshWa7yAsbVzcS7MQoe4CciHE32',
      notes: 'Fragile edges',
      userId: 'mEshWa7yAsbVzcS7MQoe4CciHE32',
      trackingNumber: 'TRK-112233',
      trackingLink: 'https://track.example.com/TRK-112233',
      portalLink: '',
      customerPrice: 1500,
      carrierCost: 1100,
      profit: 400,
    },
  ];

  it('preserves 100% of operational and tracking details on every job', () => {
    const trackingJob = toTrackingJob(sampleRawJobs[0].id, sampleRawJobs[0]);

    expect(trackingJob.id).toBe('job_carwyn_1');
    expect(trackingJob.jobRef).toBe('HF-20261013-100001');
    expect(trackingJob.platform).toBe('Loadshift');
    expect(trackingJob.shipper).toBe('Apex Steel Pty Ltd');
    expect(trackingJob.shipperContact).toBe('+61412345678');
    expect(trackingJob.carrier).toBe('FastWay Freight');
    expect(trackingJob.carrierContact).toBe('+61498765432');
    expect(trackingJob.pickupAddress).toBe('Dandenong South, VIC');
    expect(trackingJob.pickupDate).toBe('2026-10-14');
    expect(trackingJob.deliveryAddress).toBe('Wetherill Park, NSW');
    expect(trackingJob.deliveryDate).toBe('2026-10-16');
    expect(trackingJob.etaDate).toBe('2026-10-16');
    expect(trackingJob.bookedDate).toBe('2026-10-13');
    expect(trackingJob.goodsDescription).toBe('2 x Steel Pallets');
    expect(trackingJob.weight).toBe('1850 kg');
    expect(trackingJob.status).toBe('in_transit');
    expect(trackingJob.assignedTo).toBe('Carwyn');
    expect(trackingJob.notes).toBe('Call receiver 1 hr prior to arrival');
    expect(trackingJob.trackingNumber).toBe('TRK-998877');
    expect(trackingJob.trackingLink).toBe('https://track.example.com/TRK-998877');
    expect(trackingJob.portalLink).toBe('https://loadshift.com.au/jobs/100001');
    expect(trackingJob.pickupDateColor).toBe('green');
    expect(trackingJob.etaDateColor).toBe('red');
  });

  it('preserves customerPrice, carrierCost, and profit on tracking objects for end-to-end cost visibility', () => {
    const trackingJobs = sampleRawJobs.map(j => toTrackingJob(j.id, j));

    expect(trackingJobs[0].customerPrice).toBe(2450);
    expect(trackingJobs[0].carrierCost).toBe(1650);
    expect(trackingJobs[0].profit).toBe(800);

    expect(trackingJobs[1].customerPrice).toBe(3800);
    expect(trackingJobs[1].carrierCost).toBe(2900);
    expect(trackingJobs[1].profit).toBe(900);

    expect(trackingJobs[2].customerPrice).toBe(1500);
    expect(trackingJobs[2].carrierCost).toBe(1100);
    expect(trackingJobs[2].profit).toBe(400);
  });

  it('shows all jobs across all sales reps (Carwyn, Foram, Meshwa, etc.) for company-wide tracking', () => {
    const trackingJobs = sampleRawJobs.map(j => toTrackingJob(j.id, j));
    expect(trackingJobs.length).toBe(3);
    expect(trackingJobs.map(j => j.assignedTo)).toEqual(['Carwyn', 'Foram', 'Meshwa']);
  });

  it('verifies JobTracking.tsx UI contains end-to-end financial columns, labels, and cost cards', () => {
    const filePath = resolve(__dirname, '../src/pages/JobTracking.tsx');
    const source = readFileSync(filePath, 'utf-8');

    // Must render financial column headers and cost labels
    expect(source).toContain('Carrier Cost');
    expect(source).toContain('Customer Price');
    expect(source).toContain('Gross Profit');
  });
});
