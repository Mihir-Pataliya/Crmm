import { useState, useMemo } from 'react';
import {
  Search, BookOpen, Zap, Users, BarChart2,
  ChevronRight, ChevronDown, MessageCircle, Mail,
  ArrowLeft, CheckCircle2, Star, FileText, Globe,
  Shield, GitMerge, Phone, PhoneCall, PhoneOutgoing,
  Building2, Calculator, Briefcase, FileCheck, DollarSign,
  AlertTriangle, Video, Settings, Clock, Calendar, CheckSquare
} from 'lucide-react';
import { toast } from '../lib/toast';

// ─── Data ──────────────────────────────────────────────────────────────────

function renderInlineBold(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    return <span key={index}>{part}</span>;
  });
}

const CATEGORIES = [
  {
    id: 'getting-started',
    icon: Zap,
    color: 'text-amber-500',
    bg: 'bg-amber-50 border-amber-100',
    label: 'Dashboard & Navigation',
    desc: 'CRM interface, top bar dialer, search, and daily workflows',
    articles: 4,
  },
  {
    id: 'cold-calling',
    icon: PhoneOutgoing,
    color: 'text-blue-500',
    bg: 'bg-blue-50 border-blue-100',
    label: 'Cold Calling & Sales Hub',
    desc: 'Pipeline stages, auto-call verification, follow-ups, and reminders',
    articles: 5,
  },
  {
    id: 'contacts-companies',
    icon: Building2,
    color: 'text-indigo-500',
    bg: 'bg-indigo-50 border-indigo-100',
    label: 'Contacts & Companies',
    desc: 'Customer accounts, carrier directory, phone mapping, and CSV import',
    articles: 4,
  },
  {
    id: 'quoting',
    icon: Calculator,
    color: 'text-emerald-500',
    bg: 'bg-emerald-50 border-emerald-100',
    label: 'Live Quoting & Saved Quotes',
    desc: 'Multi-carrier rates, Apex/TFM login, accessorials, and PDF export',
    articles: 4,
  },
  {
    id: 'jobs-freight',
    icon: Briefcase,
    color: 'text-orange-500',
    bg: 'bg-orange-50 border-orange-100',
    label: 'All Jobs & Freight Operations',
    desc: 'Consignments, tracking numbers, Buy vs Sell rates, and PODs',
    articles: 3,
  },
  {
    id: 'communications',
    icon: PhoneCall,
    color: 'text-purple-500',
    bg: 'bg-purple-50 border-purple-100',
    label: 'Unified Communications',
    desc: 'In-app phone dialer, call recordings, SMS, Outlook, and WhatsApp',
    articles: 5,
  },
  {
    id: 'admin-profit',
    icon: DollarSign,
    color: 'text-pink-500',
    bg: 'bg-pink-50 border-pink-100',
    label: 'Profit, Escalations & Settings',
    desc: 'Margin ledgers, issue tracking, team roles, and phone numbers',
    articles: 4,
  },
];

const ARTICLES: Record<string, { title: string; time: string; content: string }[]> = {
  'getting-started': [
    {
      title: 'UweGrow CRM Overview & Core Architecture',
      time: '3 min read',
      content: `UweGrow is a specialized Freight Brokerage CRM and Quoting workspace designed for high-velocity logistics operations in Australia.

**Primary CRM Capabilities**
- **Live Carrier Quoting** — progressive real-time rate comparison across One World, DXT, TFM, Apex, and BigPost.
- **Sales & Cold Calling Hub** — targeted outreach queue with 1-click in-app dialing, automated call history verification, 9 pipeline stages, and follow-up reminders.
- **Freight Consignment Management (All Jobs)** — complete load lifecycle from Draft to Booked, Dispatched, In Transit, and Delivered with Buy vs Sell margin calculations.
- **Omni-Channel Customer Communications** — in-CRM calling, call audio recordings playback, two-way SMS messaging, Microsoft 365 Outlook mailbox sync, WhatsApp Business dispatch chat, and Microsoft Teams video meetings.
- **Financial & Operations Governance** — Profit Center margin ledgers, SLA customer escalations desk, and granular role permissions (Admin, Sales Rep, Support Agent).

**System Architecture**
All operational data is securely synced in real-time with Google Cloud Firestore, protected by role-based access rules. External carrier and telephony engines run via high-performance microservices.`,
    },
    {
      title: 'Dashboard: Metrics, KPIs & Quick Launchers',
      time: '2 min read',
      content: `The Dashboard is your operational command center, providing real-time visibility into freight movements, sales activity, and financial performance.

**Key Dashboard Panels**
- **Financial KPI Cards** — Total Revenue, Carrier Cost, Net Profit, and Average Margin percentage tracked month-to-date.
- **Live Quoting Shortcut** — instant launcher to price new pallet or carton shipments without leaving the screen.
- **Cold Calling Queue Summary** — pending outreach prospects, scheduled follow-up appointments, and overdue reminder alerts.
- **Carrier Network Health** — status of connected carrier APIs (One World, DXT, TFM, Apex, BigPost) and active credentials.
- **Recent Consignments Stream** — latest booked jobs with real-time delivery milestones and tracking links.

**Navigation Tip**
Use the left sidebar to access specific modules. The sidebar can be collapsed to maximize workspace on smaller laptop screens by clicking the toggle button at the bottom of the navigation bar.`,
    },
    {
      title: 'Top Bar: Global Search & In-App Phone Dialer',
      time: '3 min read',
      content: `The top navigation bar provides instant access to global productivity tools from any screen in the CRM.

**Top Bar Features**
- **Global Search Bar** — type any customer name, company, phone number, quote reference, or consignment tracking code to jump directly to that record.
- **Phone Dialer Icon** — opens the interactive keypad dialer. You can place outbound calls directly through your browser headset with zero desk phone hardware required.
- **Microphone Status Indicator** — ensures your browser has authorized microphone permissions for crystal-clear telephony audio.
- **Help Center Launcher** — opens this searchable documentation and FAQ knowledge base.
- **User Profile & Status Menu** — displays your logged-in role (e.g. Sales Rep Foram, Admin), your assigned outbound caller ID, and quick logout.

**Calls From CRM Best Practice**
Always keep your browser tab active and microphone permissions enabled (click the lock icon in Chrome's URL bar to verify microphone access).`,
    },
    {
      title: 'Master Daily Workflow for Sales Reps & Brokers',
      time: '3 min read',
      content: `Follow this recommended daily rhythm to maximize freight conversions, maintain 100% accurate records, and eliminate lost leads.

**Morning Routine (8:30 AM - 10:30 AM)**
1. **Check Reminders Banner** in Cold Calling Hub — review any follow-up appointments due today. Use 1-click dialing to connect with decision-makers immediately.
2. **Review Mailbox** — check for inbound rate acceptance emails or customer quote confirmations.

**Mid-Day Operations (10:30 AM - 3:00 PM)**
3. **Execute Cold Outreach** — work through your targeted Cold Calling list. Use the in-CRM dialer so all attempts are automatically logged and verified.
4. **Run Live Quotes** — as shipping requests come in, use the Live Quoting engine to compare carrier rates. Save the best options and send professional quote summaries.
5. **Convert Booked Freight** — when the shipper approves, convert the Saved Quote to a Job in All Jobs, assigning the carrier consignment tracking number.

**Afternoon Wrap-Up (3:00 PM - 5:00 PM)**
6. **Schedule Follow-Ups** — ensure every contacted lead has an updated pipeline stage and a scheduled follow-up date.
7. **Log Margins in Profit Center** — confirm finalized carrier buy rates and customer sell invoices to lock in gross profit.`,
    },
  ],
  'cold-calling': [
    {
      title: 'Cold Calling Hub: Power Prospecting & Overview',
      time: '4 min read',
      content: `The Cold Calling Hub (/cold-calling) is the sales engine of the CRM, designed for high-efficiency outbound prospecting to freight decision-makers (manufacturers, fabricators, wholesalers, distributors).

**Key Capabilities in Cold Calling**
- **Targeted Lead Roster** — filter by industry, company, state (NSW, VIC, QLD, WA, SA), and qualification status.
- **Verified Call Badging** — automatically indicates whether this lead has already been called from the CRM by matching phone numbers against live call logs.
- **Lead Pipeline Stage Selector** — update prospects across 9 sales stages with a single click.
- **Follow-Up Scheduler** — set precise follow-up dates and times with one-click presets.
- **Active Reminders Banner** — alerts you immediately when scheduled calls are due or overdue.
- **Direct In-CRM Dialer** — 1-click call initiation with mandatory audio recording and automated timestamp logging.`,
    },
    {
      title: 'Calls from CRM Only: Policy & Softphone Integration',
      time: '3 min read',
      content: `To ensure 100% data integrity, fraud prevention, compliance, and accurate performance metrics, all prospecting calls MUST be placed directly through the CRM dialer.

**Why Calls from CRM Only is Enabled**
- **Automated Activity Logging** — dialing through the CRM records the call timestamp, duration, agent name, and disposition without requiring manual data entry.
- **Automatic Call Recording** — all conversations are captured as dual-channel MP3 recordings for quality assurance, training, and customer dispute resolution.
- **Verified Status Matching** — when a sales rep calls a lead from the CRM, the system matches the dialed phone number against the database and automatically changes the stage to **Contacted**.
- **Consistent Caller ID** — outbound calls display your company's dedicated phone number, building trust and enabling direct callbacks.

**How to Dial**
Simply click the green **Phone button** next to any lead's phone number. The softphone drawer will open and connect the call through your browser headset instantly.`,
    },
    {
      title: 'The 9 Sales Pipeline Stages Explained',
      time: '4 min read',
      content: `Every lead in the Cold Calling Hub moves through a structured 9-stage pipeline to track deal progression from initial identification to closed revenue.

**Pipeline Stages & Criteria**
1. **Prospect** — newly sourced company or unverified lead. No outreach has occurred yet.
2. **Lead** — company verified as an active freight shipper with regular transport requirements.
3. **Contacted** — call placed and verified via CRM call history or answered by the decision-maker.
4. **Pitch Scheduled** — confirmed appointment booked for formal freight presentation or quote audit.
5. **Proposal Sent** — formal freight rate proposal or customized pricing agreement delivered.
6. **Negotiation** — actively discussing lane volumes, fuel surcharges, credit terms, or equipment requirements.
7. **Contract Sent** — credit application and freight service contract issued to customer for signing.
8. **Closed Won** — signed agreement received; first shipment booked through All Jobs!
9. **Closed Lost** — prospect declined, uses dedicated company fleet, or currently under contract.

**Automatic Transition**
When you place a call to a lead with stage 'Prospect' or 'Lead', the CRM verifies the call record and automatically upgrades the stage to **Contacted**.`,
    },
    {
      title: 'Automated Call History Verification & Matching',
      time: '3 min read',
      content: `No more wondering: "Did someone already call this company?" The CRM features automated background verification between call logs and lead records.

**How Verification Works**
1. When you make an outbound call using the CRM dialer, the system logs the call event with the destination phone number.
2. The CRM normalizes Australian phone numbers (handling Australian mobile +614, national 04, and landline 02/03/07/08 formats).
3. The Cold Calling Hub and Companies tables query the verified Call History logs in real-time.
4. If a matching call is found:
   - A bright green **Verified Contacted badge** appears next to the phone number.
   - The stage automatically updates to **Contacted**.
   - The exact date, time, and agent who made the call are displayed.
5. If no calls have been logged yet, a grey **No Calls badge** is displayed.`,
    },
    {
      title: 'Follow-Up Scheduler & Overdue Reminders Alert Banner',
      time: '3 min read',
      content: `Top-performing brokers never lose a deal to forgotten follow-ups. The Cold Calling Hub includes a built-in reminder notification engine.

**1-Click Follow-Up Presets**
When speaking with a prospect who says "Call me back tomorrow" or "We review freight next week", click the **Follow-Up** button on their card or row and select:
- **Today (+2 Hours)** — for immediate quotes promised by afternoon.
- **Tomorrow (10:00 AM)** — standard next-business-day morning follow-up.
- **In 3 Days** — mid-week check-in after sending rate cards.
- **Next Week (Monday 10:00 AM)** — start of next business cycle.
- **Custom Date & Time** — precision datepicker for exact scheduled meetings.

**Reminders Alert Banner**
At the top of the Cold Calling Hub, a prominent reminder banner monitors all upcoming tasks:
- **Overdue Alerts** (Red/Amber) — calls scheduled for past dates that have not been completed.
- **Due Today Alerts** (Blue) — scheduled follow-up calls due during today's shift.
- **Quick Action Buttons** — click **Call Now** to open the dialer, **Reschedule** to pick a new date, or **Snooze (15m, 1h, 1d)** if you are currently handling another shipment.`,
    },
  ],
  'contacts-companies': [
    {
      title: 'Contacts Directory: Individuals & Drivers',
      time: '3 min read',
      content: `The Contacts tab (/contacts) maintains your universal address book of individual stakeholders across customers, freight carriers, warehouse docks, and dispatchers.

**Key Contact Information Stored**
- **Full Name & Role** — e.g. Warehouse Manager, Logistics Director, Primary Driver.
- **Direct Phone & Mobile** — with 1-click dialer and SMS shortcuts.
- **Email Address** — linked to the CRM Mailbox.
- **Company Affiliation** — linked directly to the parent account in Companies.
- **Contact Type** — Customer, Carrier, Supplier, or Internal Team Member.

**Actions Available**
- **Add Contact** — manually create a new contact with full address and notes.
- **1-Click Call** — launches the in-app phone dialer.
- **Quick SMS** — opens the messaging window with pre-filled recipient.
- **Export & Filter** — filter contacts by type or search by keyword.`,
    },
    {
      title: 'Companies Directory: Commercial Accounts & Multi-Phone Matching',
      time: '3 min read',
      content: `The Companies tab (/companies) groups business accounts, parent corporations, and branch locations.

**Multi-Phone Matching Engine**
Many transport customers have multiple phone numbers (head office landline, warehouse manager mobile, receiving dock number). 
The Companies directory checks all associated phone numbers against the call history logs:
- If ANY linked phone number has received a verified call from the CRM, the company card displays a green **Contacted** badge.
- Shows total freight shipments booked, aggregate revenue, and current credit terms.

**Linked Contacts & Quotes**
Clicking any company opens its 360-degree account view, revealing:
- All linked individual contacts.
- Complete quotation history from Live Quoting.
- Active consignments in All Jobs.
- Direct communication logs (calls, SMS, emails).`,
    },
    {
      title: 'Bulk CSV Importing & Data Cleansing',
      time: '3 min read',
      content: `You can import hundreds of prospective leads, fabricator directories, or carrier contacts via standard CSV spreadsheets.

**Recommended CSV Columns**
- \`company_name\` — Company or business name (Required).
- \`phone\` — Primary telephone number (landline or mobile).
- \`contact_name\` — Primary decision-maker name.
- \`email\` — Business email address.
- \`suburb\` & \`state\` — e.g. Wetherill Park, NSW.
- \`industry\` — e.g. Structural Steel, Timber, Engineering, Packaging.
- \`notes\` — Fleet details, forklift availability, or dock opening hours.

**Import Steps**
1. Navigate to **Contacts** or **Companies**.
2. Click the **Import CSV** button.
3. Select your \`.csv\` file.
4. Verify column mapping in the preview modal.
5. Click **Confirm Import**. Records will be immediately indexed and searchable.`,
    },
    {
      title: 'Carrier Network Directory',
      time: '2 min read',
      content: `The Carrier Network sub-directory tracks the transport companies, fleet operators, and linehaul sub-contractors who move freight on your behalf.

**Carrier Record Details**
- **Carrier Name & Depots** — head office and regional depot locations.
- **Service Specializations** — B-Double linehaul, tailgate local cartage, crane trucks, oversize/extendable trailers, dangerous goods certified.
- **Dispatch Contacts** — operational phone numbers and dispatch booking email addresses.
- **Account Number & Credentials** — linked API credentials used by the Live Quoting engine.`,
    },
  ],
  'quoting': [
    {
      title: 'Live Quoting Engine: Progressive Multi-Carrier Rates',
      time: '4 min read',
      content: `The Live Quoting engine (/quotes) connects directly to major Australian freight carriers to generate real, executable freight quotes in seconds.

**Integrated Carrier Connectors**
- **One World Logistics** — express and general pallet transport.
- **DXT (Direct Freight Express)** — fast B2B carton and pallet distribution nationwide.
- **TFM Freight** — specialized heavy freight, palletized machinery, and interstate transit.
- **Apex Freight** — regional and metro transport across east coast corridors.
- **BigPost** — nationwide residential, oversize, and depot-to-depot specialist.

**Progressive Rate Streaming**
Instead of waiting 30 seconds for all carriers to respond simultaneously, UweGrow uses progressive rate streaming:
- The fastest carrier's price appears on screen within 2 to 3 seconds.
- Slower carrier APIs continue loading independently in their respective columns.
- The best rate and fastest transit time are automatically highlighted with green recommendation badges.`,
    },
    {
      title: 'Apex & TFM Automated Session Authentication',
      time: '2 min read',
      content: `Both Apex and TFM require authenticated enterprise sessions to unlock live contracted discount rate cards.

**How to Authenticate**
1. At the top of the **Live Quoting** screen, locate the **Login Apex + TFM** status bar.
2. If the badge displays a yellow indicator, click **Login Apex + TFM**.
3. The background service securely authenticates with the carrier portals and caches active session tokens.
4. When both display a green **Logged In** status, your live quote requests will execute at maximum speed with your negotiated discount tiers.

**Tip:** Authentication tokens automatically refresh, but clicking the button at the start of your shift ensures zero quote timeouts.`,
    },
    {
      title: 'Accessorials & Loading Equipment Options',
      time: '3 min read',
      content: `Inaccurate freight accessorials lead to carrier re-bills and failed deliveries. Live Quoting allows you to configure exact equipment scenarios:

**Pickup & Delivery Site Types**
- **Commercial Site** — industrial facility or warehouse with standard semi-trailer access.
- **Residential Address** — home delivery requiring rigid vehicle or tail-lift van.
- **Construction / Mine Site** — site induction required, high-vis PPE, or specific delivery window.

**Loading / Unloading Equipment**
- **Forklift Available** — standard warehouse forklift on site at pickup or delivery.
- **Tailgate Lift Required** — hydraulic tail-lift truck required (charges apply per carrier schedule).
- **Hand Unload / Driver Assist** — cartons or individual pieces hand-unloaded by driver.
- **Crane Truck / Hiab** — top-loaded steel or structural components.

**Special Freight Classifications**
- **Dangerous Goods (DG)** — Class, UN number, and packing group checkboxes for compliant chemical or battery transport.`,
    },
    {
      title: 'Saved Quotes, Customer Markup & PDF Export',
      time: '3 min read',
      content: `After calculating carrier buy rates, package and deliver a branded quote to your customer in seconds.

**Applying Customer Markup**
1. In the Live Quote results card, review the **Carrier Net Buy Rate** (e.g. $420.00 + GST).
2. Enter your desired **Markup Percentage** (e.g. 25%) or fixed dollar margin.
3. The system instantly calculates the **Customer Sell Price** (e.g. $525.00 + GST) and projected gross profit ($105.00).

**PDF Quote Generation & Email**
- Click **Export PDF Quote** to generate a clean, professional quote sheet displaying your company logo, pickup/delivery suburbs, cargo description, transit estimate, and customer sell price (carrier buy rates are strictly hidden).
- Click **Save Quote** to store the rate in the **Saved Quotes** tab (/saved-quotes) for 30 days.
- When the customer confirms, click **Convert to Job** to instantly spin up a live consignment in All Jobs.`,
    },
  ],
  'jobs-freight': [
    {
      title: 'All Jobs: Freight Consignment Lifecycle',
      time: '4 min read',
      content: `The All Jobs tab (/jobs) is your freight operations board, managing shipments from booking to final proof of delivery.

**Consignment Lifecycle Stages**
- **Draft** — quote converted or shipment details entered, pending carrier confirmation.
- **Booked** — carrier consignment note booked; booking reference generated.
- **Dispatched** — driver assigned; freight collected from pickup address.
- **In Transit** — linehaul movement between distribution hubs and regional depots.
- **Delivered** — cargo safely delivered and signed for at destination.
- **Invoiced** — customer invoice issued and carrier invoice reconciled.

**Consignment Tracking**
Every job includes a direct carrier tracking link. Click the tracking icon to view live carrier scan milestones (Collected, In Depot, Out for Delivery, Delivered).`,
    },
    {
      title: 'Buy Rates, Sell Rates & Gross Margin Tracking',
      time: '3 min read',
      content: `Every consignment in All Jobs tracks two critical financial metrics side-by-side:

**The Financial Equation**
- **Buy Rate (Carrier Cost)** — the exact net freight charge, fuel levy, and accessorial fees billed by the carrier.
- **Sell Rate (Customer Price)** — the invoiced price agreed upon with your client shipper.
- **Gross Margin ($ & %)** — calculated automatically: \`Gross Margin = Sell Price - Buy Cost\`.

**Margin Protection Flags**
- If a carrier applies unexpected waiting time or futile fees, update the Buy Rate.
- The job board flags any negative or sub-15% margin jobs in red so operations can review before customer invoicing.`,
    },
    {
      title: 'Proof of Delivery (POD) & Documents',
      time: '2 min read',
      content: `Maintaining electronic Proof of Delivery (POD) documents protects against customer non-payment claims.

**Managing Job Documents**
- **Carrier Con-Note** — upload or auto-attach the carrier shipping manifest.
- **Signed POD** — attach driver delivery signatures, time-stamped delivery photos, or warehouse stamp scans.
- **Dangerous Goods Declaration** — attach required DG shipping documentation for hazardous consignments.

Once uploaded, documents are permanently archived and can be shared with clients via a secure one-click link.`,
    },
  ],
  'communications': [
    {
      title: 'In-CRM Calling & Audio Recordings',
      time: '4 min read',
      content: `UweGrow features an integrated in-browser phone dialer, allowing sales reps and dispatchers to make and receive calls with zero desk phone hardware.

**How to Use the Softphone**
1. Click the **Dialer** icon in the top navigation bar or click the green **Phone** button next to any contact or lead.
2. The softphone dialpad will appear. Confirm your microphone is active.
3. Once connected, use in-call controls: **Mute**, **Keypad (for IVR menus)**, and **Hang Up**.

**Audio Call Recording & Dual-Channel Playback**
- All calls placed through the CRM are automatically recorded for quality assurance.
- Audio recordings are processed into dual-channel MP3 files.
- In **Call History** or on the contact's timeline, click the **Play** button on any call record to open the audio player.
- You can adjust playback speed (1.0x, 1.25x, 1.5x), scrub through the waveform, or download the audio file.`,
    },
    {
      title: 'Call History: Centralized Logs & Synchronization',
      time: '3 min read',
      content: `The Call History tab (/call-history) provides a chronological audit log of every inbound, outbound, and missed call across your entire brokerage team.

**Call History Columns & Metadata**
- **Direction** — Inbound (green arrow) vs Outbound (blue arrow).
- **Contact / Company** — linked customer or carrier name.
- **Phone Number** — normalized Australian format.
- **Duration** — call length in minutes and seconds (calls under 10 seconds flagged as unanswered).
- **Agent Name** — sales rep who initiated or answered the call (e.g. Foram).
- **Recording Player** — interactive audio player with waveform scrubbing.

**Cloud Sync Button**
Click the **Sync** button at the top right to pull any newly completed calls. The CRM also receives real-time updates as calls finish.`,
    },
    {
      title: 'Two-Way SMS & Messages: Dedicated Rep Phone Numbers',
      time: '3 min read',
      content: `The Messages tab (/messages) delivers full two-way SMS messaging with clients, freight drivers, and logistics coordinators.

**Rep Phone Number Assignment**
- Each sales rep is assigned a dedicated Australian mobile or virtual phone number (e.g. +61 480 000 000).
- When you send an SMS to a customer, the text originates from your dedicated number.
- When the customer replies from their phone, the inbound SMS routes directly into your CRM message inbox with sound and desktop notifications.

**SMS Templates**
Use quick-reply templates for:
- Quote Follow-Up ("Hi [Name], just sent your pallet quote to Melbourne...")
- Driver Dock Arrival ("Hi driver, please report to Gate 4 at 12pm...")
- Delivery Status ("Your shipment #CON-8921 has arrived safely at destination...")`,
    },
    {
      title: 'Mailbox: Microsoft 365 & Outlook Synchronization',
      time: '3 min read',
      content: `The Mailbox tab (/mailbox) integrates directly with Microsoft 365 and Outlook, bringing your freight correspondence into the CRM.

**Key Mailbox Features**
- **Unified Inbox** — view inbound and outbound email threads without switching to external apps.
- **Direct Rep Compose** — draft and send rate quotes, POD requests, or contract agreements with your corporate email signature.
- **Thread Linkage** — emails matching a contact's address automatically link to their account activity history in Contacts and Companies.`,
    },
    {
      title: 'WhatsApp Business & Microsoft Teams Integration',
      time: '3 min read',
      content: `Modern transport logistics requires multi-channel collaboration across dock staff, linehaul drivers, and enterprise clients.

**WhatsApp Business (/whatsapp)**
- Connect directly with drivers and independent sub-contractors on the road.
- Receive instant photos of cargo, damaged freight, or signed delivery dockets.
- Send pickup address Google Maps links with one click.

**Microsoft Teams (/teams)**
- Schedule customer freight reviews and rate negotiation video meetings.
- Automatically generates Microsoft Teams meeting links and adds them to calendar appointments.
- Send internal dispatch alerts into Microsoft Teams channels.`,
    },
  ],
  'admin-profit': [
    {
      title: 'Profit Center: Margin Ledgers & Financial Governance',
      time: '3 min read',
      content: `The Profit Center (/profit) provides transparency into gross profit margins, sales commission tiers, and freight ledger entries.

**Financial Ledger Data**
- **Job ID & Reference** — linked consignment number.
- **Customer Revenue** — gross invoiced amount excluding GST.
- **Carrier Net Cost** — verified linehaul and cartage expense.
- **Net Margin ($)** — realized gross profit.
- **Margin Percentage (%)** — profitability ratio.
- **Sales Rep Attribution** — agent who booked the freight.

**Margin Auditing**
Finance managers can review discrepancies between quoted carrier rates and final carrier invoices to recover carrier fuel levy creep or incorrect accessorial surcharges.`,
    },
    {
      title: 'Escalations Desk: High-Priority Freight Exceptions',
      time: '3 min read',
      content: `When a shipment is delayed, cargo is damaged, or a receiver refuses delivery, the Escalations desk (/escalations) manages urgent issue resolution.

**Escalation Priority Tiers**
- **Tier 1 (Critical)** — freight damaged in transit, linehaul truck breakdown, missing high-value cargo.
- **Tier 2 (Urgent)** — delivery delayed past booked time slot, missed warehouse dock booking.
- **Tier 3 (Standard)** — customer invoice query, POD clarification, con-note correction.

**Managing an Escalation**
1. Click **Raise Escalation** from any Job or Contact record.
2. Select the issue category and priority tier.
3. Assign the responsible team member (Support Agent, Operations Lead, or Broker).
4. Log carrier investigation notes and insurance claim numbers until resolved.`,
    },
    {
      title: 'Marketplace: App Connectors & Integrations',
      time: '2 min read',
      content: `The Marketplace tab (/integrations) manages external third-party software connections and API credentials:

**Available Integrations**
- **Voice & SMS Calling** — provides in-app phone dialer audio, outbound caller ID, and two-way messaging.
- **Microsoft 365** — powers Mailbox email sync, Outlook calendar, and Teams meetings.
- **Stripe Billing** — customer credit card payments and automated freight deposit collection.
- **Slack Alerts** — real-time webhooks for new booked jobs, hot leads, and critical escalations.
- **Carrier EDI Connectors** — API authentication keys for One World, DXT, TFM, Apex, and BigPost.`,
    },
    {
      title: 'Settings, Team Roles & Phone Number Mapping',
      time: '3 min read',
      content: `Administrators use Settings (/settings) to manage team members, assign role permissions, and configure telephone numbers.

**Available Roles & Permissions**
- **Admin / IT Admin** — unrestricted workspace access, API configuration, team management, and financial exports.
- **Team Lead** — manages sales reps and support agents; reviews pipeline stages and assignment queues.
- **Sales Rep (e.g. Foram)** — access to Cold Calling Hub, Live Quoting, Contacts, Companies, Saved Quotes, and personal Communications.
- **Support Agent** — access to All Jobs, Escalations, Tracking, and customer communications.
- **Viewer** — read-only access for financial auditors or junior staff.

**Configuring Outbound Phone Numbers**
1. Go to **Settings > Team Members**.
2. Select an employee (e.g. Foram).
3. Assign their **Outbound Phone Number** and **Extension**.
4. All calls and SMS initiated by this user will now display their unique number as Caller ID.`,
    },
  ],
};

const FAQS = [
  {
    q: 'How does the CRM automatically verify that a lead was called?',
    a: 'When you place a call using the in-CRM dialer, the system records the destination phone number in the Call History collection. The Cold Calling and Companies tables normalize the Australian phone numbers and match them in real-time. If a match is found, the status automatically changes to "Contacted", a green verified badge appears, and the call timestamp and agent name are attached.',
  },
  {
    q: 'Why are sales reps required to make calls from the CRM only?',
    a: 'Calling exclusively through the CRM ensures 100% accurate data logging, prevents duplicate prospecting, generates automated dual-channel call recordings for quality assurance, displays your corporate caller ID, and triggers automated pipeline stage updates without manual data entry.',
  },
  {
    q: 'How do follow-up reminders and the top alert banner work?',
    a: 'You can set follow-up dates using 1-click presets (Today +2h, Tomorrow 10am, In 3 Days, Next Week) or a custom picker. The Reminders Alert Banner at the top of the Cold Calling Hub scans your follow-ups: if any are due today or overdue, it alerts you with 1-click Call, Reschedule, or Snooze options.',
  },
  {
    q: 'What are the 9 stages in the sales pipeline?',
    a: 'The 9 stages are: 1. Prospect, 2. Lead, 3. Contacted (auto-assigned upon verified call), 4. Pitch Scheduled, 5. Proposal Sent, 6. Negotiation, 7. Contract Sent, 8. Closed Won, and 9. Closed Lost. You can advance any lead with a single click in the Cold Calling Hub.',
  },
  {
    q: 'Why do carrier rates load one by one in Live Quoting?',
    a: 'Live Quoting uses progressive rate streaming. Fast carriers like One World or DXT load in 2 seconds, displaying on screen immediately, while specialized carriers continue calculating in their own columns. You never have to wait for the slowest carrier to begin reviewing rates.',
  },
  {
    q: 'What does the "Login Apex + TFM" button do?',
    a: 'Apex and TFM require authenticated corporate sessions to unlock discounted contract rate cards. Clicking "Login Apex + TFM" refreshes background carrier tokens and verifies connection health so your quotes execute without timeouts.',
  },
  {
    q: 'How do I convert a Saved Quote into a Booked Job?',
    a: 'Navigate to Saved Quotes (/saved-quotes), locate the approved quote, and click "Convert to Job". The system automatically transfers shipper details, addresses, item weights, carrier buy costs, and customer sell prices into a new consignment record in All Jobs.',
  },
  {
    q: 'Where can I listen to call audio recordings?',
    a: 'Go to Call History (/call-history) or open the contact detail card in Contacts/Companies. Every completed call has an audio player with waveform scrubbing, 1.0x-1.5x playback speed control, and a download option.',
  },
  {
    q: 'How are dedicated phone numbers assigned to sales reps?',
    a: 'An Administrator goes to Settings > Team Members, selects the employee profile (e.g. Foram), and selects an available phone number. Outbound calls and SMS sent by that rep will display this number, and customer replies will route directly back to them.',
  },
  {
    q: 'What should I do if my browser microphone is blocked?',
    a: 'Click the padlock or settings icon in your browser URL address bar (next to https://www.uwegrow.com.au), locate "Microphone", set it to "Allow", and refresh the webpage. The top bar dialer indicator will turn green once authorized.',
  },
];

// ─── Component ─────────────────────────────────────────────────────────────

export default function Help() {
  const [search, setSearch]         = useState('');
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [activeArticle, setActiveArticle]   = useState<any | null>(null);
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);
  const [openFaq, setOpenFaq]       = useState<number | null>(null);

  const handleArticleClick = (article: any) => {
    setActiveArticle(article);
    setFeedbackSubmitted(false);
  };

  // Search across all articles
  const searchResults = useMemo(() => {
    if (!search.trim()) return [];
    const q = search.toLowerCase();
    const results: { category: string; article: { title: string; time: string; content: string } }[] = [];
    for (const [catId, articles] of Object.entries(ARTICLES)) {
      const cat = CATEGORIES.find(c => c.id === catId);
      for (const a of articles) {
        if (a.title.toLowerCase().includes(q) || a.content.toLowerCase().includes(q)) {
          results.push({ category: cat?.label || catId, article: a });
        }
      }
    }
    return results;
  }, [search]);

  const currentCategoryData = activeCategory ? CATEGORIES.find(c => c.id === activeCategory) : null;
  const currentArticles = activeCategory ? (ARTICLES[activeCategory] || []) : [];

  // ── Article view ──
  if (activeArticle) {
    return (
      <div className="max-w-3xl mx-auto pb-16">
        <button onClick={() => setActiveArticle(null)}
          className="flex items-center gap-2 text-sm text-gray-500 hover:text-gray-800 mb-6 transition-colors group">
          <ArrowLeft size={16} className="group-hover:-translate-x-0.5 transition-transform" />
          Back to {currentCategoryData?.label || 'Help Center'}
        </button>

        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          {/* Article header */}
          <div className="px-8 pt-8 pb-6 border-b border-gray-100">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-xs font-bold text-orange-500 bg-orange-50 border border-orange-100 px-2 py-0.5 rounded-full">
                {currentCategoryData?.label}
              </span>
              <span className="text-xs text-gray-400">{activeArticle.time}</span>
            </div>
            <h1 className="text-2xl font-bold text-gray-900">{activeArticle.title}</h1>
          </div>

          {/* Article body */}
          <div className="px-8 py-6">
            <div className="prose prose-sm max-w-none text-gray-700 leading-relaxed space-y-4">
              {activeArticle.content.split('\n\n').map((para: string, i: number) => {
                if (para.startsWith('**') && para.endsWith('**')) {
                  return <h3 key={i} className="text-base font-bold text-gray-900 mt-4">{para.replace(/\*\*/g, '')}</h3>;
                }
                if (para.includes('\n') && para.split('\n').some(l => l.startsWith('-'))) {
                  const lines = para.split('\n');
                  return (
                    <div key={i}>
                      {lines.map((line: string, j: number) =>
                        line.startsWith('-') ? (
                          <div key={j} className="flex items-start gap-2 ml-4 my-1">
                            <CheckCircle2 size={14} className="text-green-500 flex-shrink-0 mt-0.5" />
                            <span className="text-sm text-gray-700">{renderInlineBold(line.slice(1).trim())}</span>
                          </div>
                        ) : (
                          <p key={j} className="text-sm text-gray-700 font-bold mt-3">{renderInlineBold(line)}</p>
                        )
                      )}
                    </div>
                  );
                }
                if (para.startsWith('```')) {
                  return (
                    <div key={i} className="bg-gray-900 rounded-xl p-4 my-3">
                      <code className="text-green-400 text-xs font-mono whitespace-pre">
                        {para.replace(/```\w*\n?/, '').replace(/```$/, '')}
                      </code>
                    </div>
                  );
                }
                return (
                  <p key={i} className="text-sm text-gray-700 leading-relaxed">{renderInlineBold(para)}</p>
                );
              })}
            </div>
          </div>

          {/* Helpful? */}
          <div className="px-8 py-6 border-t border-gray-100 bg-gray-50 flex items-center justify-between">
            <p className="text-sm text-gray-600 font-medium">Was this article helpful?</p>
            <div className="flex gap-2">
              <button 
                onClick={() => { setFeedbackSubmitted(true); toast.success('Thank you for your feedback!'); }} 
                disabled={feedbackSubmitted}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-bold text-green-700 bg-green-50 border border-green-200 rounded-lg hover:bg-green-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                👍 Yes
              </button>
              <button 
                onClick={() => { setFeedbackSubmitted(true); toast.success('Thank you for your feedback!'); }} 
                disabled={feedbackSubmitted}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-bold text-gray-600 bg-white border border-gray-200 rounded-lg hover:bg-gray-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                👎 No
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Category view ──
  if (activeCategory) {
    return (
      <div className="max-w-4xl mx-auto pb-16">
        <button onClick={() => setActiveCategory(null)}
          className="flex items-center gap-2 text-sm text-gray-500 hover:text-gray-800 mb-6 transition-colors group">
          <ArrowLeft size={16} className="group-hover:-translate-x-0.5 transition-transform" />
          Back to Help Center
        </button>

        <div className="flex items-center gap-4 mb-8">
          {currentCategoryData && (
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center border ${currentCategoryData.bg}`}>
              <currentCategoryData.icon size={22} className={currentCategoryData.color} />
            </div>
          )}
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{currentCategoryData?.label}</h1>
            <p className="text-sm text-gray-500">{currentArticles.length} articles</p>
          </div>
        </div>

        <div className="space-y-3">
          {currentArticles.map((article, i) => (
            <button key={i} onClick={() => handleArticleClick(article)}
              className="w-full bg-white border border-gray-200 rounded-2xl p-5 flex items-center justify-between hover:border-orange-300 hover:shadow-sm transition-all group text-left">
              <div className="flex items-start gap-4">
                <div className="w-9 h-9 rounded-xl bg-orange-50 border border-orange-100 flex items-center justify-center flex-shrink-0 mt-0.5">
                  <FileText size={16} className="text-orange-500" />
                </div>
                <div>
                  <p className="font-bold text-gray-900 group-hover:text-orange-600 transition-colors">{article.title}</p>
                  <p className="text-xs text-gray-400 mt-0.5">{article.time}</p>
                </div>
              </div>
              <ChevronRight size={18} className="text-gray-300 group-hover:text-orange-400 group-hover:translate-x-0.5 transition-all flex-shrink-0 ml-4" />
            </button>
          ))}
        </div>
      </div>
    );
  }

  // ── Main help center view ──
  return (
    <div className="max-w-5xl mx-auto pb-16 space-y-10">

      {/* Hero */}
      <div className="bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 rounded-3xl px-8 py-12 text-center relative overflow-hidden">
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute top-0 left-1/4 w-64 h-64 bg-orange-500/10 rounded-full blur-3xl" />
          <div className="absolute bottom-0 right-1/4 w-48 h-48 bg-indigo-500/10 rounded-full blur-3xl" />
        </div>
        <div className="relative">
          <div className="inline-flex items-center gap-2 bg-orange-500/10 border border-orange-500/30 text-orange-400 text-xs font-bold px-3 py-1 rounded-full mb-4">
            <BookOpen size={12} /> Help Center & Knowledge Base
          </div>
          <h1 className="text-3xl font-bold text-white mb-2">How can we help you?</h1>
          <p className="text-gray-400 text-sm mb-8">Search all modules, cold calling workflows, live quoting, dialer guides, and FAQs</p>

          {/* Search */}
          <div className="max-w-lg mx-auto relative">
            <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text" value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Search tabs, cold calling, live quotes, dialer, follow-ups..."
              className="w-full pl-11 pr-4 py-4 bg-white/10 border border-white/20 rounded-2xl text-white placeholder-gray-400 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50 focus:border-orange-500/50 transition-all backdrop-blur"
            />
          </div>

          {/* Search results */}
          {search && (
            <div className="max-w-lg mx-auto mt-3 bg-white rounded-2xl shadow-2xl border border-gray-100 overflow-hidden text-left">
              {searchResults.length === 0 ? (
                <div className="px-4 py-6 text-center text-sm text-gray-400">
                  No articles found for "{search}"
                </div>
              ) : (
                searchResults.slice(0, 8).map((r, i) => (
                  <button key={i} onClick={() => { setSearch(''); setActiveCategory(CATEGORIES.find(c => c.label === r.category)?.id || null); handleArticleClick(r.article); }}
                    className="w-full flex items-start gap-3 px-4 py-3 hover:bg-orange-50 transition-colors border-b border-gray-50 last:border-0">
                    <FileText size={14} className="text-orange-400 flex-shrink-0 mt-0.5" />
                    <div className="text-left">
                      <p className="text-sm font-bold text-gray-800">{r.article.title}</p>
                      <p className="text-xs text-gray-400">{r.category}</p>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Categories */}
      <div>
        <h2 className="text-xl font-bold text-gray-900 mb-4">Browse by Module & Workflow</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {CATEGORIES.map(cat => (
            <button key={cat.id} onClick={() => setActiveCategory(cat.id)}
              className="bg-white border border-gray-200 rounded-2xl p-5 text-left hover:border-orange-300 hover:shadow-md transition-all group">
              <div className={`w-11 h-11 rounded-xl flex items-center justify-center border ${cat.bg} mb-4`}>
                <cat.icon size={20} className={cat.color} />
              </div>
              <h3 className="font-bold text-gray-900 group-hover:text-orange-600 transition-colors">{cat.label}</h3>
              <p className="text-xs text-gray-400 mt-1 mb-3">{cat.desc}</p>
              <div className="flex items-center justify-between">
                <span className="text-xs text-gray-400">{cat.articles} articles</span>
                <ChevronRight size={15} className="text-gray-300 group-hover:text-orange-400 group-hover:translate-x-0.5 transition-all" />
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Popular articles */}
      <div>
        <h2 className="text-xl font-bold text-gray-900 mb-4">📌 Essential Guides & Workflows</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[
            { cat: 'cold-calling', idx: 0 },
            { cat: 'cold-calling', idx: 1 },
            { cat: 'cold-calling', idx: 3 },
            { cat: 'cold-calling', idx: 4 },
            { cat: 'quoting', idx: 0 },
            { cat: 'communications', idx: 0 },
            { cat: 'jobs-freight', idx: 0 },
            { cat: 'admin-profit', idx: 3 },
          ].map(({ cat, idx }, i) => {
            const article = ARTICLES[cat]?.[idx];
            const catData = CATEGORIES.find(c => c.id === cat);
            if (!article) return null;
            return (
              <button key={i}
                onClick={() => { setActiveCategory(cat); setActiveArticle(article); }}
                className="flex items-center gap-3 bg-white border border-gray-200 rounded-xl p-4 text-left hover:border-orange-300 hover:shadow-sm transition-all group">
                <Star size={14} className="text-orange-400 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-gray-800 group-hover:text-orange-600 transition-colors truncate">{article.title}</p>
                  <p className="text-xs text-gray-400 mt-0.5">{catData?.label} · {article.time}</p>
                </div>
                <ChevronRight size={14} className="text-gray-300 flex-shrink-0 ml-auto group-hover:text-orange-400 transition-colors" />
              </button>
            );
          })}
        </div>
      </div>

      {/* FAQ */}
      <div>
        <h2 className="text-xl font-bold text-gray-900 mb-4">❓ Frequently Asked Questions</h2>
        <div className="space-y-2">
          {FAQS.map((faq, i) => (
            <div key={i} className="bg-white border border-gray-200 rounded-2xl overflow-hidden transition-all">
              <button
                onClick={() => setOpenFaq(openFaq === i ? null : i)}
                className="w-full flex items-center justify-between px-6 py-4 text-left hover:bg-gray-50 transition-colors"
              >
                <span className="font-bold text-gray-900 text-sm pr-4">{faq.q}</span>
                <ChevronDown size={16} className={`text-gray-400 flex-shrink-0 transition-transform duration-200 ${openFaq === i ? 'rotate-180' : ''}`} />
              </button>
              {openFaq === i && (
                <div className="px-6 pb-5 text-sm text-gray-600 leading-relaxed border-t border-gray-50 pt-3 bg-gray-50">
                  {faq.a}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Contact support */}
      <div className="bg-gradient-to-r from-orange-50 to-amber-50 border border-orange-200 rounded-3xl p-8">
        <div className="text-center mb-6">
          <h2 className="text-xl font-bold text-gray-900">Still need assistance?</h2>
          <p className="text-sm text-gray-500 mt-1">Our freight operations and technical engineering team is here to assist you</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-xl mx-auto">
          <a href="mailto:admin@humefreight.com.au"
            className="flex items-center gap-3 bg-white border border-orange-200 rounded-2xl p-5 hover:border-orange-400 hover:shadow-sm transition-all group">
            <div className="w-10 h-10 bg-orange-100 rounded-xl flex items-center justify-center flex-shrink-0">
              <Mail size={18} className="text-orange-600" />
            </div>
            <div>
              <p className="font-bold text-gray-900 text-sm group-hover:text-orange-600 transition-colors">Operations Email</p>
              <p className="text-xs text-gray-400">admin@humefreight.com.au</p>
            </div>
          </a>
          <a href="https://wa.me/61480000000" target="_blank" rel="noreferrer"
            className="flex items-center gap-3 bg-white border border-green-200 rounded-2xl p-5 hover:border-green-400 hover:shadow-sm transition-all group">
            <div className="w-10 h-10 bg-green-100 rounded-xl flex items-center justify-center flex-shrink-0">
              <MessageCircle size={18} className="text-green-600" />
            </div>
            <div>
              <p className="font-bold text-gray-900 text-sm group-hover:text-green-600 transition-colors">WhatsApp Dispatch Desk</p>
              <p className="text-xs text-gray-400">Direct message with support</p>
            </div>
          </a>
        </div>
      </div>

    </div>
  );
}
