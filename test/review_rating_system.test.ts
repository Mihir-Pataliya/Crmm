import { describe, it, expect } from 'vitest';
import { contactSchema, companySchema } from '../src/lib/schemas';
import { normalizeReviewRating, REVIEW_RATINGS } from '../src/components/common/ReviewRatingDropdown';

describe('Review & Quality Rating System Suite', () => {
  describe('1. Schema Validation', () => {
    it('allows valid review rating values on contacts', () => {
      const validRatings = ['excellent', 'good', 'fair', 'poor', 'terrible', 'unrated'];
      validRatings.forEach(rating => {
        const contact = {
          name: 'Apex Test Contact',
          email: 'test@apexexample.com.au',
          rating,
          reviewNotes: 'High volume freight shipper'
        };
        const res = contactSchema.safeParse(contact);
        expect(res.success).toBe(true);
        if (res.success) {
          expect(res.data.rating).toBe(rating);
        }
      });
    });

    it('allows null and optional review rating on contacts', () => {
      const contactWithoutRating = {
        name: 'Apex Test Contact 2',
        email: 'test2@apexexample.com.au'
      };
      const res = contactSchema.safeParse(contactWithoutRating);
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.rating).toBeUndefined();
      }
    });

    it('allows valid review rating values on companies', () => {
      const company = {
        name: 'Apex Heavy Haulage Pty Ltd',
        domain: 'apexexample.com.au',
        rating: 'excellent',
        reviewNotes: 'Top tier freight client'
      };
      const res = companySchema.safeParse(company);
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.rating).toBe('excellent');
      }
    });
  });

  describe('2. normalizeReviewRating & Rating Configuration', () => {
    it('correctly maps rating IDs to standard canonical options', () => {
      expect(normalizeReviewRating('excellent')).toBe('excellent');
      expect(normalizeReviewRating('good')).toBe('good');
      expect(normalizeReviewRating('fair')).toBe('fair');
      expect(normalizeReviewRating('poor')).toBe('poor');
      expect(normalizeReviewRating('terrible')).toBe('terrible');
      expect(normalizeReviewRating('unrated')).toBe(null);
    });

    it('handles case-insensitivity and whitespace cleanly', () => {
      expect(normalizeReviewRating(' Excellent ')).toBe('excellent');
      expect(normalizeReviewRating('GOOD')).toBe('good');
      expect(normalizeReviewRating('Fair')).toBe('fair');
      expect(normalizeReviewRating('POOR')).toBe('poor');
      expect(normalizeReviewRating('TERRIBLE')).toBe('terrible');
    });

    it('normalizes star and numeric representations', () => {
      expect(normalizeReviewRating('5')).toBe('excellent');
      expect(normalizeReviewRating('4')).toBe('good');
      expect(normalizeReviewRating('3')).toBe('fair');
      expect(normalizeReviewRating('2')).toBe('poor');
      expect(normalizeReviewRating('1')).toBe('terrible');
      expect(normalizeReviewRating('5 stars')).toBe('excellent');
    });

    it('falls back gracefully to null for unknown or empty values', () => {
      expect(normalizeReviewRating(null)).toBe(null);
      expect(normalizeReviewRating(undefined)).toBe(null);
      expect(normalizeReviewRating('unknown_rating_key')).toBe(null);
      expect(normalizeReviewRating('')).toBe(null);
    });

    it('defines distinct colors and descriptions for all tiers', () => {
      expect(Object.keys(REVIEW_RATINGS)).toHaveLength(5);
      expect(REVIEW_RATINGS.excellent.label).toBe('Excellent');
      expect(REVIEW_RATINGS.good.label).toBe('Good');
      expect(REVIEW_RATINGS.fair.label).toBe('Fair');
      expect(REVIEW_RATINGS.poor.label).toBe('Poor');
      expect(REVIEW_RATINGS.terrible.label).toBe('Terrible');
    });
  });

  describe('3. Bidirectional Sync Logic Simulation', () => {
    it('simulates contact-to-lead review sync', () => {
      const mockLead = {
        id: 'lead-101',
        phoneNumber: '0468 008 308',
        companyName: 'Apex Transport',
        rating: 'unrated'
      };

      const updatedContact = {
        id: 'contact-202',
        phone: '+61468008308',
        rating: 'excellent',
        reviewNotes: 'Rates agreed, fast turnaround'
      };

      // Match phone digits
      const cleanPhone = (p: string) => (p || '').replace(/[^\d]/g, '').slice(-8);
      const isMatch = cleanPhone(mockLead.phoneNumber) === cleanPhone(updatedContact.phone);
      expect(isMatch).toBe(true);

      if (isMatch) {
        mockLead.rating = updatedContact.rating;
      }
      expect(mockLead.rating).toBe('excellent');
    });

    it('simulates lead-to-contact review sync', () => {
      const mockContact = {
        id: 'contact-303',
        phone: '0485 078 008',
        company: 'Melbourne Steel',
        rating: 'unrated'
      };

      const updatedLead = {
        id: 'lead-404',
        phoneNumber: '+61485078008',
        rating: 'poor',
        reviewNotes: 'Price sensitive, non-responsive'
      };

      const cleanPhone = (p: string) => (p || '').replace(/[^\d]/g, '').slice(-8);
      const isMatch = cleanPhone(mockContact.phone) === cleanPhone(updatedLead.phoneNumber);
      expect(isMatch).toBe(true);

      if (isMatch) {
        mockContact.rating = updatedLead.rating;
      }
      expect(mockContact.rating).toBe('poor');
    });
  });
});
