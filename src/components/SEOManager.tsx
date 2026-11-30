import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const PAGE_SEO_MAP: Record<string, { title: string; description: string }> = {
  '/': {
    title: 'Dashboard — UweGrow Freight Platform',
    description: 'Overview of freight operations, live rate quote activity, carrier performance, and team activity.',
  },
  '/login': {
    title: 'Sign In — UweGrow Freight Platform',
    description: 'Access your UweGrow Freight CRM and live carrier rate quoting engine portal.',
  },
  '/quotes': {
    title: 'Live Rate Quoting — UweGrow Freight Platform',
    description: 'Compare live freight rates across One World, DXT, BigPost, Hunter Express, CRL, Localfreight, and Northline in seconds.',
  },
  '/one-world-booking': {
    title: 'One World Booking — UweGrow Freight Platform',
    description: 'Review shipment details and complete the selected One World Courier booking.',
  },
  '/saved-quotes': {
    title: 'Saved Freight Quotes — UweGrow Freight Platform',
    description: 'Review, manage, export, and email saved customer freight quotes.',
  },
  '/jobs': {
    title: 'Freight Jobs & Shipments — UweGrow Freight Platform',
    description: 'Track, manage, and audit active freight jobs, dispatches, and carrier assignments.',
  },
  '/contacts': {
    title: 'Carrier & Customer Contacts — UweGrow Freight Platform',
    description: 'Manage carrier contacts, customer accounts, lead pipelines, and communications.',
  },
  '/deals': {
    title: 'Deals & Opportunities — UweGrow Freight Platform',
    description: 'Track freight sales deals, pipeline value, and conversion rates.',
  },
  '/mailbox': {
    title: 'Freight Mailbox & Email Sync — UweGrow Freight Platform',
    description: 'Integrated team email inbox for customer freight inquiries and carrier dispatch.',
  },
  '/teams': {
    title: 'Teams & Jitsi Video Calls — UweGrow Freight Platform',
    description: 'Collaborate with your freight logistics team in real-time via video calls and group chat.',
  },
  '/whatsapp': {
    title: 'WhatsApp Operations Hub — UweGrow Freight Platform',
    description: 'Integrated WhatsApp messaging for carrier dispatchers and driver updates.',
  },
  '/dialer': {
    title: 'Telephony & Call Center — UweGrow Freight Platform',
    description: 'Twilio powered phone dialer for carrier calls, client follow-ups, and recorded logs.',
  },
  '/profit': {
    title: 'Profit Center & Margin Analytics — UweGrow Freight Platform',
    description: 'Analyze freight job profit margins, revenue performance, and agent commission tracking.',
  },
  '/integrations': {
    title: 'Integrations & API Settings — UweGrow Freight Platform',
    description: 'Connect carrier APIs, Microsoft 365, Twilio, WhatsApp, and custom webhooks.',
  },
  '/help': {
    title: 'Help Center & Documentation — UweGrow Freight Platform',
    description: 'Guides, API documentation, and platform tutorials for UweGrow Freight CRM.',
  },
  '/settings': {
    title: 'Profile Settings — UweGrow Freight Platform',
    description: 'Manage personal profile, notifications, and security preferences.',
  },
};

export default function SEOManager() {
  const location = useLocation();

  useEffect(() => {
    const currentPath = location.pathname;
    const seoInfo = PAGE_SEO_MAP[currentPath] || {
      title: 'UweGrow — Next-Gen Freight CRM & Live Rate Quoting Platform',
      description: 'Australia\'s premier freight CRM & operations platform. Manage contacts, calls, jobs, and live rate quotes across major carriers instantly.',
    };

    // Update document title
    document.title = seoInfo.title;

    // Update Meta Description
    let metaDescription = document.querySelector('meta[name="description"]');
    if (!metaDescription) {
      metaDescription = document.createElement('meta');
      metaDescription.setAttribute('name', 'description');
      document.head.appendChild(metaDescription);
    }
    metaDescription.setAttribute('content', seoInfo.description);

    // Update OG Title
    let ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', seoInfo.title);

    // Update OG Description
    let ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute('content', seoInfo.description);

    // Update Canonical URL
    let canonical = document.querySelector('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      document.head.appendChild(canonical);
    }
    canonical.setAttribute('href', `https://www.uwegrow.com.au${currentPath}`);

  }, [location]);

  return null;
}
