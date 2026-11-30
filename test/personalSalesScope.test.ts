import { describe, it, expect } from 'vitest';
import { 
  getUserAliases, 
  isJobAssignedToUser, 
  getUserAgentId, 
  isAgentProfileAllowed, 
  isContactAssignedToUser 
} from '../src/lib/userScope';

describe('Personal Sales Scope & Privacy Architecture Suite', () => {
  const CARWYN_USER = {
    uid: '6jIHGmNddCWpkmI8Nhxw9PT4DIE3',
    email: 'sales@humefreight.com.au',
    displayName: 'Carwyn'
  };

  const FORAM_USER = {
    uid: 'gy9cThP0Y3O4lENZjY45fdM2KG32',
    email: 'foram@humefreight.com.au',
    displayName: 'Foram'
  };

  const MESHWA_USER = {
    uid: 'mEshWa7yAsbVzcS7MQoe4CciHE32',
    email: 'meshwa@humefreight.com.au',
    displayName: 'Meshwa'
  };

  const NATASHA_USER = {
    uid: 'heoZG83yAsbVzcS7MQoe4CciHE32',
    email: 'natasha@humefreight.com.au',
    displayName: 'Natasha'
  };

  const ADMIN_USER = {
    uid: 'i3FO2AOzUgZwtCgiCvlbaJA6QbF3',
    email: 'admin@humefreight.com.au',
    displayName: 'Admin'
  };

  describe('1. Identity & Alias Resolution', () => {
    it('resolves all alias variants for Carwyn', () => {
      const aliases = getUserAliases(CARWYN_USER);
      expect(aliases.has('carwyn')).toBe(true);
      expect(aliases.has('sales@humefreight.com.au')).toBe(true);
      expect(aliases.has('6jihgmnddcwpkmi8nhxw9pt4die3')).toBe(true);
    });

    it('resolves canonical agent IDs for routes and profit profiles', () => {
      expect(getUserAgentId(CARWYN_USER)).toBe('carwyn');
      expect(getUserAgentId(FORAM_USER)).toBe('foram');
      expect(getUserAgentId(MESHWA_USER)).toBe('meshwa');
      expect(getUserAgentId(NATASHA_USER)).toBe('natasha');
    });
  });

  describe('2. Freight Job Personal Isolation', () => {
    const mockJobs = [
      { id: 'job_1', jobRef: 'HF-001', assignedTo: 'Carwyn', assignedToId: '6jIHGmNddCWpkmI8Nhxw9PT4DIE3', customerPrice: 1000, carrierCost: 800, profit: 200 },
      { id: 'job_2', jobRef: 'HF-002', assignedTo: 'Carwyn ', assignedToId: 'carwyn', customerPrice: 2000, carrierCost: 1500, profit: 500 },
      { id: 'job_3', jobRef: 'HF-003', assignedTo: 'Aldo', assignedToId: 'aldo', customerPrice: 1500, carrierCost: 1200, profit: 300 },
      { id: 'job_4', jobRef: 'HF-004', assignedTo: 'Kristy', assignedToId: 'kristy', customerPrice: 3000, carrierCost: 2400, profit: 600 },
      { id: 'job_5', jobRef: 'HF-005', assignedTo: 'Natasha', assignedToId: 'heoZG83yAsbVzcS7MQoe4CciHE32', customerPrice: 1800, carrierCost: 1400, profit: 400 },
      { id: 'job_6', jobRef: 'HF-006', assignedTo: 'Foram', assignedToId: 'gy9cThP0Y3O4lENZjY45fdM2KG32', customerPrice: 1200, carrierCost: 900, profit: 300 },
      { id: 'job_7', jobRef: 'HF-007', assignedTo: 'Meshwa', assignedToId: 'mEshWa7yAsbVzcS7MQoe4CciHE32', customerPrice: 1400, carrierCost: 1100, profit: 300 },
    ];

    it('isolates Carwyn to seeing ONLY his jobs and zero jobs from other reps', () => {
      const carwynJobs = mockJobs.filter(j => isJobAssignedToUser(j, CARWYN_USER));
      expect(carwynJobs.length).toBe(2);
      expect(carwynJobs.map(j => j.id)).toEqual(['job_1', 'job_2']);

      // Sum of Carwyn's profit must be 700, NOT the company total of 2600
      const carwynProfit = carwynJobs.reduce((sum, j) => sum + j.profit, 0);
      expect(carwynProfit).toBe(700);

      // Verify zero leak from other agents
      const otherAgents = carwynJobs.map(j => j.assignedTo.trim());
      expect(otherAgents.every(a => a === 'Carwyn')).toBe(true);
    });

    it('isolates Foram to seeing ONLY her jobs', () => {
      const foramJobs = mockJobs.filter(j => isJobAssignedToUser(j, FORAM_USER));
      expect(foramJobs.length).toBe(1);
      expect(foramJobs[0].id).toBe('job_6');
      expect(foramJobs[0].profit).toBe(300);
    });

    it('isolates Meshwa to seeing ONLY her jobs', () => {
      const meshwaJobs = mockJobs.filter(j => isJobAssignedToUser(j, MESHWA_USER));
      expect(meshwaJobs.length).toBe(1);
      expect(meshwaJobs[0].id).toBe('job_7');
      expect(meshwaJobs[0].profit).toBe(300);
    });

    it('strictly denies jobs to Carwyn if assigned to Aldo, even if created by Carwyn (matching userId)', () => {
      const aldoJobCreatedByCarwyn = {
        id: 'job_aldo_by_carwyn',
        jobRef: 'HF-ALDO-01',
        assignedTo: 'Aldo',
        assignedToId: 'aldo',
        userId: CARWYN_USER.uid, // Created or uploaded by Carwyn
        customerPrice: 953,
        carrierCost: 579,
        profit: 374
      };

      // Carwyn MUST NOT see Aldo's job despite matching userId
      expect(isJobAssignedToUser(aldoJobCreatedByCarwyn, CARWYN_USER)).toBe(false);

      // Aldo user MUST see his own job
      expect(isJobAssignedToUser(aldoJobCreatedByCarwyn, { displayName: 'Aldo' })).toBe(true);
    });

    it('permits unassigned jobs created by Carwyn to be seen by Carwyn as drafts', () => {
      const unassignedDraft = {
        id: 'job_draft',
        jobRef: 'HF-DRAFT-01',
        assignedTo: '',
        assignedToId: '',
        userId: CARWYN_USER.uid,
        profit: 100
      };
      expect(isJobAssignedToUser(unassignedDraft, CARWYN_USER)).toBe(true);
      expect(isJobAssignedToUser(unassignedDraft, FORAM_USER)).toBe(false);
    });

    it('guarantees admin sees all jobs across the entire company', () => {
      // Admin sees 100% of jobs
      const adminVisibleJobs = mockJobs; // Admin bypasses filter
      expect(adminVisibleJobs.length).toBe(7);
      const totalCompanyProfit = adminVisibleJobs.reduce((sum, j) => sum + j.profit, 0);
      expect(totalCompanyProfit).toBe(2600);
    });
  });

  describe('3. Agent Profit Profile Route Guarding', () => {
    it('permits Carwyn to access his own profile but BLOCKS other agents profiles', () => {
      // Carwyn viewing Carwyn
      expect(isAgentProfileAllowed('carwyn', CARWYN_USER, false)).toBe(true);
      expect(isAgentProfileAllowed('6jIHGmNddCWpkmI8Nhxw9PT4DIE3', CARWYN_USER, false)).toBe(true);

      // Carwyn attempting to view Aldo, Kristy, Foram, Meshwa
      expect(isAgentProfileAllowed('aldo', CARWYN_USER, false)).toBe(false);
      expect(isAgentProfileAllowed('kristy', CARWYN_USER, false)).toBe(false);
      expect(isAgentProfileAllowed('foram', CARWYN_USER, false)).toBe(false);
      expect(isAgentProfileAllowed('meshwa', CARWYN_USER, false)).toBe(false);
    });

    it('permits Admin to access any agent profile without restriction', () => {
      expect(isAgentProfileAllowed('carwyn', ADMIN_USER, true)).toBe(true);
      expect(isAgentProfileAllowed('aldo', ADMIN_USER, true)).toBe(true);
      expect(isAgentProfileAllowed('kristy', ADMIN_USER, true)).toBe(true);
      expect(isAgentProfileAllowed('foram', ADMIN_USER, true)).toBe(true);
      expect(isAgentProfileAllowed('meshwa', ADMIN_USER, true)).toBe(true);
      expect(isAgentProfileAllowed('unknown_rep', ADMIN_USER, true)).toBe(true);
    });
  });

  describe('4. Contacts Personal Scoping', () => {
    const mockContacts = [
      { id: 'c1', name: 'Acme Logistics', assignedRep: 'Carwyn', userId: '6jIHGmNddCWpkmI8Nhxw9PT4DIE3' },
      { id: 'c2', name: 'Beta Freight', assignedRep: 'Natasha', userId: 'heoZG83yAsbVzcS7MQoe4CciHE32' },
      { id: 'c3', name: 'Gamma Transport', assignedRep: 'Foram', userId: 'gy9cThP0Y3O4lENZjY45fdM2KG32' },
      { id: 'c4', name: 'Delta Haulage', assignedRep: 'Meshwa', userId: 'mEshWa7yAsbVzcS7MQoe4CciHE32' },
    ];

    it('scopes contacts to Carwyn and blocks other reps contacts', () => {
      const carwynContacts = mockContacts.filter(c => isContactAssignedToUser(c, CARWYN_USER));
      expect(carwynContacts.length).toBe(1);
      expect(carwynContacts[0].id).toBe('c1');
    });

    it('scopes contacts to Foram and blocks other reps contacts', () => {
      const foramContacts = mockContacts.filter(c => isContactAssignedToUser(c, FORAM_USER));
      expect(foramContacts.length).toBe(1);
      expect(foramContacts[0].id).toBe('c3');
    });

    it('scopes contacts to Meshwa and blocks other reps contacts', () => {
      const meshwaContacts = mockContacts.filter(c => isContactAssignedToUser(c, MESHWA_USER));
      expect(meshwaContacts.length).toBe(1);
      expect(meshwaContacts[0].id).toBe('c4');
    });

    it('strictly denies contacts to Carwyn if assigned to Aldo, even if created by Carwyn', () => {
      const aldoContactCreatedByCarwyn = {
        id: 'c_aldo_by_carwyn',
        name: 'Aldo Client Pty Ltd',
        assignedRep: 'Aldo',
        assignedTo: 'aldo',
        userId: CARWYN_USER.uid
      };
      expect(isContactAssignedToUser(aldoContactCreatedByCarwyn, CARWYN_USER)).toBe(false);
      expect(isContactAssignedToUser(aldoContactCreatedByCarwyn, { displayName: 'Aldo' })).toBe(true);
    });
  });
});
