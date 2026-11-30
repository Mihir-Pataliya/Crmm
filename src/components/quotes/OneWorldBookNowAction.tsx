import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, Check, CheckCircle2, Download, FileText,
  Loader2, Package, Plus, ShieldCheck, Truck, X
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { apiFetch } from '../../lib/api';
import { toast } from '../../lib/toast';
import {
  getOneWorldMockPrice,
  ONE_WORLD_MOCK_PRICE_LABEL
} from '../../../server/integrations/oneWorldMockPricing.js';
import {
  buildOneWorldBookingTestDraft,
  getOneWorldBookingPayloadPreview,
  getOneWorldBookingMode,
  getOneWorldRealBookingDocumentId,
  getOneWorldRealDocuments,
  getOneWorldTestBookingDocumentId,
  getOneWorldMockDocuments,
  postOneWorldMockBooking,
  postOneWorldRealBooking,
  validateOneWorldBookingTestDraft
} from '../../services/oneWorldBookingDraft';
import type {
  OneWorldBookingModeStatus,
  OneWorldBookingTestDraft,
  OneWorldMockBookingResponse,
  OneWorldMockDocument
} from '../../services/oneWorldBookingDraft';

interface OneWorldBookNowActionProps {
  quote: Record<string, unknown>;
  shipment: Record<string, unknown>;
  items: Record<string, unknown>[];
  quoteIdentity: string;
  isBookingPage?: boolean;
  onBack?: () => void;
}

type MockScenario = 'success' | 'validation-error' | 'api-error';
type WizardForm = Record<string, string>;
type PackageForm = {
  id: string;
  type: string;
  quantity: string;
  weight: string;
  length: string;
  width: string;
  height: string;
  options: string[];
  nonStackable: boolean;
};

interface BookingProgress {
  form: WizardForm;
  packages: PackageForm[];
  scenario: MockScenario;
  realConfirmed: boolean;
  step: number;
  bookingCompleted: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readBookingProgress(storageKey: string): BookingProgress | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const saved: unknown = JSON.parse(raw);
    if (!isRecord(saved) || !isRecord(saved.form) || !Array.isArray(saved.packages)) return null;
    if (
      !saved.form ||
      typeof saved.step !== 'number' ||
      !Number.isInteger(saved.step) ||
      saved.step < 0 ||
      saved.step >= STEPS.length
    ) {
      return null;
    }

    const form = Object.fromEntries(
      Object.entries(saved.form).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    );
    const packages = saved.packages.filter((item): item is PackageForm =>
      isRecord(item) &&
      typeof item.id === 'string' &&
      typeof item.type === 'string' &&
      typeof item.quantity === 'string' &&
      typeof item.weight === 'string' &&
      typeof item.length === 'string' &&
      typeof item.width === 'string' &&
      typeof item.height === 'string' &&
      Array.isArray(item.options) &&
      item.options.every((option) => typeof option === 'string') &&
      typeof item.nonStackable === 'boolean'
    );
    const scenario = ['success', 'validation-error', 'api-error'].includes(String(saved.scenario))
      ? saved.scenario as MockScenario
      : 'success';

    return {
      form,
      packages,
      scenario,
      realConfirmed: saved.realConfirmed === true,
      step: saved.step,
      bookingCompleted: saved.bookingCompleted === true
    };
  } catch (error) {
    console.warn('[OneWorld Booking] Could not restore saved booking form progress:', error);
    return null;
  }
}

function saveBookingProgress(storageKey: string, progress: BookingProgress): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(progress));
  } catch (error) {
    console.warn('[OneWorld Booking] Could not save booking form progress:', error);
  }
}

const STEPS = [
  { title: 'Shipment Details', icon: Truck },
  { title: 'Packages', icon: Package },
  { title: 'Options & Services', icon: ShieldCheck },
  { title: 'Review & Book', icon: Check }
];

const COUNTRIES = ['Australia', 'New Zealand', 'United States', 'United Kingdom', 'Other'];
const PACKAGE_TYPES = ['Carton', 'Pallet', 'Skid', 'Crate', 'Drum', 'Roll', 'Satchel', 'Other'];
const OPTION_FIELDS = [
  { key: 'customerRef', label: 'Customer Reference', required: true },
  { key: 'description', label: 'Goods Description', required: true },
  { key: 'pickupCompany', label: 'Company Name', required: true },
  { key: 'pickupFirstName', label: 'Contact First Name', required: true },
  { key: 'pickupLastName', label: 'Contact Last Name', required: true },
  { key: 'pickupEmail', label: 'Email', required: false },
  { key: 'pickupPhone', label: 'Phone', required: true },
  { key: 'pickupAddress1', label: 'Address Line 1', required: true },
  { key: 'pickupAddress2', label: 'Address Line 2', required: false },
  { key: 'pickupAddress3', label: 'Address Line 3', required: false },
  { key: 'pickupCity', label: 'City', required: true },
  { key: 'pickupState', label: 'State / Province', required: true },
  { key: 'pickupPostcode', label: 'Postcode', required: true },
  { key: 'pickupDepot', label: 'Depot', required: false },
  { key: 'pickupInstructions', label: 'Pickup Instructions', required: false },
  { key: 'deliveryCompany', label: 'Company Name', required: true },
  { key: 'deliveryFirstName', label: 'Contact First Name', required: true },
  { key: 'deliveryLastName', label: 'Contact Last Name', required: true },
  { key: 'deliveryEmail', label: 'Email', required: false },
  { key: 'deliveryPhone', label: 'Phone', required: true },
  { key: 'deliveryAddress1', label: 'Address Line 1', required: true },
  { key: 'deliveryAddress2', label: 'Address Line 2', required: false },
  { key: 'deliveryAddress3', label: 'Address Line 3', required: false },
  { key: 'deliveryCity', label: 'City', required: true },
  { key: 'deliveryState', label: 'State / Province', required: true },
  { key: 'deliveryPostcode', label: 'Postcode', required: true },
  { key: 'deliveryDepot', label: 'Depot', required: false },
  { key: 'deliveryInstructions', label: 'Delivery Instructions', required: false },
  { key: 'collectionFromTime', label: 'Collection From (pickup local time)', required: true },
  { key: 'collectionUntilTime', label: 'Collection Until (pickup local time)', required: true }
] as const;

function text(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  return '';
}

function getValue(source: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = text(source[key]);
    if (value) return value;
  }
  return '';
}

function formatOneWorldTimeForInput(value: string): string {
  const match = value.match(/^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/);
  return match ? `${match[3]}-${match[2]}-${match[1]}T${match[4]}:${match[5]}` : '';
}

function formatInputForOneWorld(value: string): string {
  if (typeof value !== 'string') return '';
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]} ${match[4]}:${match[5]}` : '';
}

function formatQuoteDateForInput(value: string): string {
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const local = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return local ? `${local[3]}-${local[2]}-${local[1]}` : '';
}

function splitContactName(location: Record<string, unknown>): { firstName: string; lastName: string } {
  const explicitFirst = text(location.firstName);
  const explicitLast = text(location.lastName);
  if (explicitFirst || explicitLast) {
    return { firstName: explicitFirst, lastName: explicitLast };
  }
  const fullName = text(location.contact);
  if (!fullName) return { firstName: '', lastName: '' };
  const parts = fullName.split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] || '',
    lastName: parts.slice(1).join(' ')
  };
}

function hasTailLiftEquipment(location: Record<string, unknown>): boolean {
  if (typeof location.tailLift === 'boolean') return location.tailLift;
  return /tail[\s_-]*(lift|gate)/i.test(text(location.equipment));
}

function createInitialForm(draft: OneWorldBookingTestDraft): WizardForm {
  const pickup = draft.pickup as Record<string, unknown>;
  const delivery = draft.delivery as Record<string, unknown>;
  const pickupName = splitContactName(pickup);
  const deliveryName = splitContactName(delivery);
  const fromTime = formatOneWorldTimeForInput(draft.collectionFromTime);
  const untilTime = fromTime ? `${fromTime.slice(0, 10)}T17:00` : '';
  return {
    customerRef: draft.customerRef,
    description: draft.description,
    pickupCompany: draft.pickup.company,
    pickupFirstName: pickupName.firstName,
    pickupLastName: pickupName.lastName,
    pickupEmail: text(pickup.email),
    pickupPhone: draft.pickup.phone,
    pickupAddress1: draft.pickup.address,
    pickupAddress2: text(pickup.address2),
    pickupAddress3: text(pickup.address3),
    pickupCountry: text(pickup.country) || 'Australia',
    pickupState: draft.pickup.state,
    pickupCity: draft.pickup.suburb,
    pickupPostcode: draft.pickup.postcode,
    pickupAddressType: draft.pickup.addressType,
    pickupTailLift: hasTailLiftEquipment(pickup) ? 'Yes' : 'No',
    pickupDepot: draft.pickup.depot,
    pickupInstructions: draft.pickup.instructions,
    deliveryCompany: draft.delivery.company,
    deliveryFirstName: deliveryName.firstName,
    deliveryLastName: deliveryName.lastName,
    deliveryEmail: text(delivery.email),
    deliveryPhone: draft.delivery.phone,
    deliveryAddress1: draft.delivery.address,
    deliveryAddress2: text(delivery.address2),
    deliveryAddress3: text(delivery.address3),
    deliveryCountry: text(delivery.country) || 'Australia',
    deliveryState: draft.delivery.state,
    deliveryCity: draft.delivery.suburb,
    deliveryPostcode: draft.delivery.postcode,
    deliveryAddressType: draft.delivery.addressType,
    deliveryTailLift: hasTailLiftEquipment(delivery) ? 'Yes' : 'No',
    deliveryDepot: draft.delivery.depot,
    deliveryInstructions: draft.delivery.instructions,
    collectionFromTime: fromTime,
    collectionUntilTime: untilTime,
    declaredValue: draft.declaredValue === null ? '' : String(draft.declaredValue),
    currency: draft.currency || 'AUD',
    warranty: draft.warranty === null ? '0' : String(draft.warranty),
    dangerousGoods: draft.dangerousGoods === null ? 'false' : String(draft.dangerousGoods),
    lithiumBatteries: '',
    dangerousGoodsDetails: draft.dangerousGoodsDetails,
    carbonNeutral: draft.carbonNeutral === null ? 'false' : String(draft.carbonNeutral),
    commercialInvoice: draft.commercialInvoice,
    commercialInvoiceIncluded: draft.commercialInvoice ? 'Yes' : 'No',
    reasonForExport: '',
    importerTaxId: '',
    invoiceItems: '',
    countryOfOrigin: '',
    hsTariffCode: '',
    deliverySignatureType: '',
    notificationReceiver: '',
    deliveryDate: formatQuoteDateForInput(draft.deliveryDate),
    incoterms: draft.incoterms,
    paperless: draft.paperless === null ? 'false' : String(draft.paperless),
    removeCommercialInvoice: 'false',
    allDuties: draft.allDuties === null ? 'false' : String(draft.allDuties),
    airSeaDepot: '',
    paperworkFile: '',
    timeslotBooking: 'false',
    bookingPackageType: draft.bookingPackageType,
    carrierServiceId: draft.carrierServiceId,
    stackable: draft.stackable === null ? 'true' : String(draft.stackable),
    carbonNeutralChoice: draft.carbonNeutral === null ? 'false' : String(draft.carbonNeutral),
    deliverySignature: '',
    notificationEmail: '',
    notificationPhone: '',
    commercialInvoiceRemoved: 'false'
  };
}

function createPackageRows(draft: OneWorldBookingTestDraft): PackageForm[] {
  if (draft.items.length) {
    return draft.items.map((item, index) => ({
      id: `package-${index + 1}`,
      type: item.type || 'Carton',
      quantity: String(item.quantity || ''),
      weight: String(item.weight || ''),
      length: String(item.length || ''),
      width: String(item.width || ''),
      height: String(item.height || ''),
      options: [],
      nonStackable: false
    }));
  }
  return [{
    id: 'package-1', type: 'Carton', quantity: '1', weight: '', length: '', width: '', height: '',
    options: [], nonStackable: false
  }];
}

function isOneWorldQuote(quote: Record<string, unknown>): boolean {
  return /one[\s-]*world|\bowc\b/i.test([
    quote.provider, quote.carrier, quote.portal, quote.carrierName
  ].map(text).join(' '));
}

function fieldLabel(label: string, required?: boolean): ReactNode {
  return <>{label}{required && <span className="ml-1 text-rose-600" aria-label="required">*</span>}</>;
}

function downloadDocument(document: OneWorldMockDocument) {
  if (document.url) {
    try {
      const url = new URL(document.url);
      if (url.protocol === 'https:') {
        window.open(url.toString(), '_blank', 'noopener,noreferrer');
        return;
      }
    } catch {
      return;
    }
  }
  if (!document.Base64) return;
  const bytes = Uint8Array.from(atob(document.Base64), (character) => character.charCodeAt(0));
  const blob = new Blob([bytes], { type: document.ContentType });
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement('a');
  anchor.href = url;
  anchor.download = document.fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

function getDocumentButtonLabel(fileName: string): string {
  if (/confirm|booking/i.test(fileName)) return 'Download Booking Confirmation';
  if (/label/i.test(fileName)) return 'Download Shipping Label';
  if (/consignment|connote/i.test(fileName)) return 'Download Consignment Note';
  return `Download ${fileName || 'Document'}`;
}

function getTrackingLink(response: OneWorldMockBookingResponse): string {
  for (const key of ['TrackingUrl', 'TrackingURL', 'trackingUrl', 'trackingLink']) {
    const raw = text(response[key]);
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (url.protocol === 'https:') return url.toString();
    } catch {
      continue;
    }
  }
  return '';
}

function formatBookingAddress(
  location: OneWorldBookingTestDraft['pickup'],
  address2 = '',
  address3 = '',
  country = ''
): string {
  const street = [location.address, address2, address3].map(text).filter(Boolean).join(', ');
  const locality = [location.suburb, location.state, location.postcode, country].map(text).filter(Boolean).join(' ');
  return [location.company, street, locality].filter(Boolean).join(' · ') || 'Not available';
}

function InputField({
  label, value, onChange, required, type = 'text', placeholder, error, min, step
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: string;
  placeholder?: string;
  error?: string;
  min?: string;
  step?: string;
}) {
  return (
    <label className="block text-sm font-semibold text-slate-700">
      {fieldLabel(label, required)}
      <input
        type={type}
        required={required}
        min={min}
        step={step}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={`mt-1.5 w-full rounded-lg border px-3 py-2.5 font-normal text-slate-900 outline-none transition focus:border-orange-500 focus:ring-2 focus:ring-orange-100 ${error ? 'border-rose-400' : 'border-slate-300'}`}
      />
      {error && <span className="mt-1 block text-xs font-medium text-rose-600">{error}</span>}
    </label>
  );
}

function SelectField({
  label, value, onChange, options
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
}) {
  return (
    <label className="block text-sm font-semibold text-slate-700">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-normal text-slate-900 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option === 'true' ? 'Yes' : option === 'false' ? 'No' : option}
          </option>
        ))}
      </select>
    </label>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="mb-4 border-b border-slate-100 pb-2 text-sm font-black uppercase tracking-wide text-slate-800">{children}</h3>;
}

function makeSubmissionDraft(
  base: OneWorldBookingTestDraft,
  form: WizardForm,
  packages: PackageForm[]
): OneWorldBookingTestDraft {
  const extra = {
    ...form,
    invoiceItems: (form.invoiceItems || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
    packages
  };
  return {
    ...base,
    customerRef: form.customerRef,
    description: form.description,
    carrierServiceId: form.carrierServiceId,
    bookingPackageType: form.bookingPackageType,
    collectionFromTime: formatInputForOneWorld(form.collectionFromTime),
    collectionTimeWindow: formatInputForOneWorld(form.collectionUntilTime),
    deliveryDate: formatInputForOneWorld(form.deliveryDate) || form.deliveryDate,
    dangerousGoods: form.dangerousGoods === 'true',
    dangerousGoodsDetails: form.dangerousGoodsDetails,
    declaredValue: form.declaredValue ? Number(form.declaredValue) : null,
    currency: form.currency,
    warranty: form.warranty === '' ? 0 : Number(form.warranty),
    allDuties: form.allDuties === 'true',
    carbonNeutral: form.carbonNeutral === 'true',
    signature: Boolean(form.deliverySignatureType),
    notifications: Boolean(form.notificationReceiver),
    incoterms: form.incoterms,
    paperless: form.paperless === 'true',
    items: packages.map((item) => ({
      quantity: Number(item.quantity) || 0,
      weight: Number(item.weight) || 0,
      length: Number(item.length) || 0,
      width: Number(item.width) || 0,
      height: Number(item.height) || 0,
      type: item.type,
      options: item.options,
      nonStackable: item.nonStackable
    })),
    pickup: {
      ...base.pickup,
      company: form.pickupCompany,
      firstName: form.pickupFirstName,
      lastName: form.pickupLastName,
      email: form.pickupEmail,
      phone: form.pickupPhone,
      address: form.pickupAddress1,
      address2: form.pickupAddress2,
      address3: form.pickupAddress3,
      country: form.pickupCountry,
      state: form.pickupState,
      suburb: form.pickupCity,
      postcode: form.pickupPostcode,
      addressType: form.pickupAddressType,
      tailLift: form.pickupTailLift === 'Yes',
      depot: form.pickupDepot,
      instructions: form.pickupInstructions
    },
    delivery: {
      ...base.delivery,
      company: form.deliveryCompany,
      firstName: form.deliveryFirstName,
      lastName: form.deliveryLastName,
      email: form.deliveryEmail,
      phone: form.deliveryPhone,
      address: form.deliveryAddress1,
      address2: form.deliveryAddress2,
      address3: form.deliveryAddress3,
      country: form.deliveryCountry,
      state: form.deliveryState,
      suburb: form.deliveryCity,
      postcode: form.deliveryPostcode,
      addressType: form.deliveryAddressType,
      tailLift: form.deliveryTailLift === 'Yes',
      depot: form.deliveryDepot,
      instructions: form.deliveryInstructions
    },
    bookingForm: extra
  } as OneWorldBookingTestDraft;
}

export function OneWorldBookNowAction({
  quote,
  shipment,
  items,
  quoteIdentity,
  isBookingPage = false,
  onBack
}: OneWorldBookNowActionProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const draftResult = useMemo(() => {
    try {
      return { draft: buildOneWorldBookingTestDraft(quote, shipment, items, quoteIdentity), error: '' };
    } catch (error) {
      return { draft: null, error: error instanceof Error ? error.message : 'Could not prepare the OWC test draft.' };
    }
  }, [items, quote, quoteIdentity, shipment]);
  const baseDraft = draftResult.draft;
  const progressStorageKey = `owc-booking-draft:v1:${user?.uid || 'guest'}:${quoteIdentity}`;
  const savedProgress = useMemo(
    () => readBookingProgress(progressStorageKey),
    [progressStorageKey]
  );
  const [isOpen, setIsOpen] = useState(isBookingPage);
  const [step, setStep] = useState(savedProgress?.step ?? 0);
  const [form, setForm] = useState<WizardForm>(() => savedProgress?.form ?? (
    baseDraft ? createInitialForm(baseDraft) : {}
  ));
  const [packages, setPackages] = useState<PackageForm[]>(() => savedProgress?.packages ?? (
    baseDraft ? createPackageRows(baseDraft) : []
  ));
  const [scenario, setScenario] = useState<MockScenario>(savedProgress?.scenario ?? 'success');
  const [realConfirmed, setRealConfirmed] = useState(savedProgress?.realConfirmed ?? false);
  const [bookingCompleted, setBookingCompleted] = useState(savedProgress?.bookingCompleted ?? false);
  const [bookingModeStatus, setBookingModeStatus] = useState<OneWorldBookingModeStatus | null>(null);
  const [modeLoadError, setModeLoadError] = useState('');
  const [isLoadingMode, setIsLoadingMode] = useState(false);
  const [booking, setBooking] = useState<OneWorldMockBookingResponse | null>(null);
  const [jobRef, setJobRef] = useState('');
  const [bookingJob, setBookingJob] = useState<Record<string, unknown> | null>(null);
  const [confirmedDraft, setConfirmedDraft] = useState<OneWorldBookingTestDraft | null>(null);
  const [bookingDocumentId, setBookingDocumentId] = useState('');
  const [documents, setDocuments] = useState<OneWorldMockDocument[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoadingDocuments, setIsLoadingDocuments] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [documentsError, setDocumentsError] = useState('');
  const [payloadPreview, setPayloadPreview] = useState('');
  const [isLoadingPayloadPreview, setIsLoadingPayloadPreview] = useState(false);
  const submissionLock = useRef(false);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);

  const currentDraft = baseDraft ? makeSubmissionDraft(baseDraft, form, packages) : null;
  const mockPriceDraft = isOpen && currentDraft ? currentDraft : baseDraft;
  const mockPrice = mockPriceDraft ? getOneWorldMockPrice(mockPriceDraft) : null;
  const isRealBooking = bookingModeStatus?.mode === 'real';
  const missingRealCredentials = isRealBooking && bookingModeStatus !== null && !bookingModeStatus.credentialsConfigured;
  const isOneWorld = isOneWorldQuote(quote);
  const serviceName = text(quote.serviceName ?? quote.service ?? quote.carrierServiceName) || 'Selected service';
  const carrierName = text(quote.provider ?? quote.carrier ?? quote.portal ?? quote.carrierName) || 'One World Courier';
  const price = Number(quote.priceInc ?? quote.price_inc ?? quote.priceEx ?? quote.price_ex ?? quote.cost);
  const packageCount = packages.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const totalWeight = packages.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.weight) || 0), 0);
  const validationErrors = currentDraft ? validateOneWorldBookingTestDraft(currentDraft) : [];
  const bookingReference = text(booking?.BookingReference) || 'Not available';
  const owcNumber = text(booking?.OwcNumber) || 'Not available';
  const trackingNumber = getValue(booking || {}, 'TrackingNumber', 'trackingNumber', 'CarrierTrackingNumber');
  const carrierTrackingNumber = getValue(booking || {}, 'CarrierTrackingNumber');
  const trackingReference = trackingNumber || owcNumber.replace(/^Not available$/, '') || bookingReference.replace(/^Not available$/, '');
  const carrierTrackingUrl = booking ? getTrackingLink(booking) : '';
  const trackShipmentUrl = carrierTrackingUrl ||
    (trackingReference ? `/tracking?search=${encodeURIComponent(trackingReference)}` : '');
  const confirmedService = getValue(booking || {}, 'ServiceName', 'CarrierServiceName', 'serviceName') ||
    confirmedDraft?.serviceName || 'Not available';
  const rawBookingDate = getValue(booking || {}, 'BookingDate', 'BookedDate', 'CreatedAt', 'CreatedDate') ||
    text(bookingJob?.bookedDate);
  const parsedBookingDate = rawBookingDate ? new Date(rawBookingDate) : null;
  const formattedBookingDate = parsedBookingDate && Number.isFinite(parsedBookingDate.getTime())
    ? parsedBookingDate.toLocaleString()
    : rawBookingDate || 'Not available';
  const quoteAmount = confirmedDraft?.declaredQuoteAmount;
  const formattedQuoteAmount = typeof quoteAmount === 'number' && Number.isFinite(quoteAmount)
    ? `${confirmedDraft?.currency || 'AUD'} ${quoteAmount.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : 'Not available';
  const formattedMockPrice = mockPrice
    ? `${mockPrice.currency} ${mockPrice.amount.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : 'Not available';

  useEffect(() => {
    if (!isOpen) return;
    const frame = window.requestAnimationFrame(() => {
      stepHeadingRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [booking, isOpen, step]);

  useEffect(() => {
    if (!isBookingPage) return;
    saveBookingProgress(progressStorageKey, {
      form,
      packages,
      scenario,
      realConfirmed,
      step,
      bookingCompleted
    });
  }, [bookingCompleted, form, isBookingPage, packages, progressStorageKey, realConfirmed, scenario, step]);

  useEffect(() => {
    if (!isOneWorld || !user?.uid) return;
    let active = true;
    getOneWorldBookingMode(apiFetch)
      .then((status) => {
        if (active) {
          setBookingModeStatus(status);
          setModeLoadError('');
        }
      })
      .catch((error) => {
        if (active) {
          setModeLoadError(
            error instanceof Error
              ? error.message
              : 'Could not determine One World booking mode from backend.'
          );
        }
      });
    return () => {
      active = false;
    };
  }, [isOneWorld, user?.uid]);

  if (!isOneWorld) return null;

  const setField = (key: string, value: string) => {
    setPayloadPreview('');
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  function returnFromBookingPage() {
    if (isSubmitting) return;
    if (isBookingPage) {
      onBack?.();
      return;
    }
    setIsOpen(false);
  }

  function updatePackage(id: string, key: keyof PackageForm, value: string | boolean | string[]) {
    setPayloadPreview('');
    setPackages((previous) => previous.map((item) => item.id === id ? { ...item, [key]: value } : item));
  }

  async function showPayloadPreview() {
    if (!currentDraft || isLoadingPayloadPreview) return;
    setIsLoadingPayloadPreview(true);
    setErrorMessage('');
    try {
      const result = await getOneWorldBookingPayloadPreview(apiFetch, currentDraft);
      setPayloadPreview(JSON.stringify(result.payload, null, 2));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not load the OWC payload preview.';
      setErrorMessage(message);
      toast.error(message);
    } finally {
      setIsLoadingPayloadPreview(false);
    }
  }

  function validateStep(currentStep: number): string[] {
    const errors: string[] = [];
    if (currentStep === 0) {
      for (const field of OPTION_FIELDS) {
        if (field.required && !form[field.key]?.trim()) errors.push(`${field.label} is required.`);
      }
      if (!form.collectionUntilTime || form.collectionUntilTime < form.collectionFromTime) {
        errors.push('Collection Until must be the same time or later than Collection From.');
      }
      const minimumPickup = baseDraft ? formatOneWorldTimeForInput(baseDraft.collectionFromTime) : '';
      if (minimumPickup && form.collectionFromTime < minimumPickup) {
        errors.push('Collection From must be on or after the next valid weekday morning in the pickup timezone.');
      }
      if (form.pickupEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.pickupEmail)) errors.push('Pickup email is invalid.');
      if (form.deliveryEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.deliveryEmail)) errors.push('Delivery email is invalid.');
    }
    if (currentStep === 1) {
      if (!packages.length) errors.push('Add at least one package.');
      packages.forEach((item, index) => {
        if (!item.quantity || Number(item.quantity) <= 0) errors.push(`Package ${index + 1}: quantity must be greater than zero.`);
        if (!item.weight || Number(item.weight) <= 0) errors.push(`Package ${index + 1}: weight must be greater than zero.`);
        if ([item.length, item.width, item.height].some((value) => !value || Number(value) <= 0)) {
          errors.push(`Package ${index + 1}: enter positive length, width, and height.`);
        }
      });
    }
    if (currentStep === 2) {
      const DGSelected = form.dangerousGoods === 'true';
      if (DGSelected && !form.dangerousGoodsDetails.trim()) errors.push('Provide details for dangerous goods.');
      if (form.declaredValue && (!Number.isFinite(Number(form.declaredValue)) || Number(form.declaredValue) < 0)) {
        errors.push('Declared value must be a non-negative number.');
      }
    }
    return errors;
  }

  async function copyPayloadPreview() {
    if (!payloadPreview) return;
    try {
      await navigator.clipboard.writeText(payloadPreview);
      toast.success('Final OWC API payload copied.');
    } catch (error) {
      const message = error instanceof Error
        ? `Could not copy the OWC payload: ${error.message}`
        : 'Could not copy the OWC payload. Check browser clipboard permissions.';
      setErrorMessage(message);
      toast.error(message);
    }
  }

  async function submitBooking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionLock.current || isSubmitting || booking || bookingCompleted || !baseDraft) return;
    if (isLoadingMode) {
      setErrorMessage('Checking One World booking mode. Please wait a moment and try again.');
      return;
    }
    if (modeLoadError) {
      setErrorMessage(modeLoadError);
      return;
    }
    if (!user?.uid) {
      setErrorMessage(
        isRealBooking
          ? 'Please sign in before placing a booking.'
          : 'Sign in with a Firebase Auth Emulator user before running this test.'
      );
      return;
    }
    if (missingRealCredentials) {
      setErrorMessage('One World API credentials (ONEWORLD_API_KEY) are missing on the backend server.');
      return;
    }
    if (isRealBooking && !realConfirmed) {
      setErrorMessage('Please tick the confirmation box to acknowledge this will create a real shipment.');
      return;
    }
    if (isRealBooking && !form.carrierServiceId?.trim()) {
      setErrorMessage('Carrier Service ID is missing from this quote and is required for live booking.');
      return;
    }
    const errors = [...validateStep(0), ...validateStep(1), ...validateStep(2)];
    if (errors.length) {
      setErrorMessage(errors.join(' '));
      setStep(0);
      return;
    }
    const formDraft = makeSubmissionDraft(baseDraft, form, packages);
    const submissionDraft = !isRealBooking && mockPrice
      ? {
          ...formDraft,
          declaredQuoteAmount: mockPrice.amount,
          quotedPriceCurrency: mockPrice.currency
        }
      : formDraft;
    const draftErrors = validateOneWorldBookingTestDraft(submissionDraft);
    if (draftErrors.length) {
      setErrorMessage(draftErrors.join(' '));
      setStep(1);
      return;
    }

    submissionLock.current = true;
    setIsSubmitting(true);
    setErrorMessage('');
    setDocumentsError('');
    try {
      if (isRealBooking) {
        const documentId = getOneWorldRealBookingDocumentId(user.uid, submissionDraft);
        const result = await postOneWorldRealBooking(apiFetch, {
          confirmed: true,
          documentId,
          userName: user.displayName || user.email?.split('@')[0] || '',
          draft: submissionDraft
        });
        setBooking(result.booking);
        setBookingCompleted(true);
        setBookingJob(result.job);
        setConfirmedDraft(submissionDraft);
        setBookingDocumentId(documentId);
        setJobRef(String(result.job.jobRef || ''));
        setDocuments(result.documents || []);
        if (result.documentsUnavailable || !result.documents?.length) {
          setDocumentsError('Booking confirmed. Documents are not yet available from One World. You can try retrieving them again.');
        }
        toast.success(`Booking confirmed: ${result.booking.BookingReference || result.booking.OwcNumber || 'Success'}`);
      } else {
        const documentId = getOneWorldTestBookingDocumentId(user.uid, submissionDraft);
        const result = await postOneWorldMockBooking(apiFetch, {
          confirmed: true,
          scenario,
          documentId,
          userName: user.displayName || user.email?.split('@')[0] || '',
          draft: submissionDraft
        });
        setBooking(result.booking);
        setBookingCompleted(true);
        setBookingJob(result.job);
        setConfirmedDraft(submissionDraft);
        setBookingDocumentId(documentId);
        setJobRef(String(result.job.jobRef || ''));
        toast.success(`Local OWC test ${result.booking.BookingReference} saved to My Jobs. No carrier request was sent.`);

        if (result.booking.OwcNumber) {
          setIsLoadingDocuments(true);
          try {
            const resultDocuments = await getOneWorldMockDocuments(apiFetch, result.booking.OwcNumber);
            setDocuments(resultDocuments.documents);
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Could not load local test documents.';
            setDocumentsError(message);
            toast.error(message);
          } finally {
            setIsLoadingDocuments(false);
          }
        }
      }
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : isRealBooking
          ? 'One World booking failed.'
          : 'Local OWC test booking failed.';
      setErrorMessage(message);
      toast.error(message);
    } finally {
      submissionLock.current = false;
      setIsSubmitting(false);
    }
  }

  async function retrieveRealDocuments() {
    const owcNumber = text(booking?.OwcNumber);
    if (!owcNumber || !bookingDocumentId || isLoadingDocuments) return;
    setIsLoadingDocuments(true);
    setDocumentsError('');
    try {
      const result = await getOneWorldRealDocuments(apiFetch, owcNumber, bookingDocumentId);
      setDocuments(result.documents);
      if (!result.documents.length) {
        setDocumentsError('Booking confirmed. Documents are not yet available from One World. You can try again later.');
      }
    } catch (error) {
      console.error('[OneWorld Booking] Document retrieval failed:', error);
      setDocumentsError('Booking confirmed, but documents could not be retrieved yet. Please try again later.');
    } finally {
      setIsLoadingDocuments(false);
    }
  }

  function renderInput(
    key: string,
    label: string,
    required = false,
    type = 'text',
    min?: string,
    step?: string
  ) {
    return (
      <InputField
        key={key}
        label={label}
        required={required}
        type={type}
        value={form[key] || ''}
        onChange={(value) => setField(key, value)}
        min={min}
        step={step}
        error={errorMessage && required && !form[key]?.trim() ? `${label} is required` : undefined}
      />
    );
  }

  function renderAddressSection(side: 'pickup' | 'delivery') {
    const prefix = side === 'pickup' ? 'pickup' : 'delivery';
    const heading = side === 'pickup' ? 'Pickup (From)' : 'Delivery (To)';
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <SectionTitle>{heading}</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-2">
          {renderInput(`${prefix}Company`, 'Company Name', true)}
          {renderInput(`${prefix}FirstName`, 'Contact First Name', true)}
          {renderInput(`${prefix}LastName`, 'Contact Last Name', true)}
          {renderInput(`${prefix}Email`, 'Email', false, 'email')}
          {renderInput(`${prefix}Phone`, 'Phone', true, 'tel')}
          {renderInput(`${prefix}Address1`, 'Address Line 1', true)}
          {renderInput(`${prefix}Address2`, 'Address Line 2')}
          {renderInput(`${prefix}Address3`, 'Address Line 3')}
          <SelectField
            label="Country"
            value={form[`${prefix}Country`] || 'Australia'}
            onChange={(value) => setField(`${prefix}Country`, value)}
            options={COUNTRIES}
          />
          {renderInput(`${prefix}State`, 'State / Province', true)}
          {renderInput(`${prefix}City`, 'City', true)}
          {renderInput(`${prefix}Postcode`, 'Postcode', true)}
          <SelectField
            label="Address Type"
            value={form[`${prefix}AddressType`] || 'Commercial'}
            onChange={(value) => setField(`${prefix}AddressType`, value)}
            options={['Commercial', 'Residential', 'Depot', 'Other']}
          />
          <SelectField
            label="Tail Lift Required"
            value={form[`${prefix}TailLift`] || 'false'}
            onChange={(value) => setField(`${prefix}TailLift`, value)}
            options={['No', 'Yes']}
          />
          {renderInput(`${prefix}Depot`, 'Depot')}
          <div className="sm:col-span-2">{renderInput(`${prefix}Instructions`, `${side === 'pickup' ? 'Pickup' : 'Delivery'} Instructions`)}</div>
        </div>
      </section>
    );
  }

  function renderStep() {
    if (step === 0) {
      return (
        <div className="space-y-5">
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <SectionTitle>Customer & Reference</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-2">
              {renderInput('customerRef', 'Customer Reference', true)}
              {renderInput('description', 'Goods Description', true)}
            </div>
          </section>
          {renderAddressSection('pickup')}
          {renderAddressSection('delivery')}
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <SectionTitle>Collection Window</SectionTitle>
            <p className="mb-3 text-xs text-slate-500">Times are local to the pickup location. Defaults to the next valid weekday morning.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {renderInput('collectionFromTime', 'Collection From Date & Time', true, 'datetime-local', baseDraft ? formatOneWorldTimeForInput(baseDraft.collectionFromTime) : undefined)}
              {renderInput('collectionUntilTime', 'Collection Until Date & Time', true, 'datetime-local', form.collectionFromTime)}
            </div>
          </section>
        </div>
      );
    }

    if (step === 1) {
      return (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-slate-900">Shipment packages</h3>
              <p className="text-sm text-slate-500">Enter individual package type, count, weight and dimensions.</p>
            </div>
            <button
              type="button"
              onClick={() => setPackages((current) => [...current, {
                id: `package-${Date.now()}`, type: 'Carton', quantity: '1', weight: '', length: '', width: '', height: '', options: [], nonStackable: false
              }])}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-orange-50 px-3 py-2 text-sm font-bold text-orange-800 hover:bg-orange-100"
            >
              <Plus size={16} /> Add package
            </button>
          </div>
          {packages.map((item, index) => (
            <article key={item.id} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
              <div className="mb-4 flex items-center justify-between">
                <h4 className="font-bold text-slate-900">Package {index + 1}</h4>
                {packages.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove package ${index + 1}`}
                    onClick={() => setPackages((current) => current.filter(({ id }) => id !== item.id))}
                    className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <SelectField label="Package Type" value={item.type} onChange={(value) => updatePackage(item.id, 'type', value)} options={PACKAGE_TYPES} />
                {(['quantity', 'weight', 'length', 'width', 'height'] as const).map((key) => (
                  <InputField
                    key={key}
                    label={key === 'quantity' ? 'Quantity' : key[0].toUpperCase() + key.slice(1) + (key === 'weight' ? ' (kg)' : ' (cm)')}
                    type="number"
                    value={item[key]}
                    onChange={(value) => updatePackage(item.id, key, value)}
                    required
                  />
                ))}
              </div>
              <div className="mt-4 flex flex-wrap gap-4 text-sm">
                <label className="inline-flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={item.options.includes('Fragile')}
                    onChange={(event) => updatePackage(item.id, 'options', event.target.checked
                      ? [...item.options, 'Fragile']
                      : item.options.filter((option) => option !== 'Fragile'))}
                  />
                  Fragile
                </label>
                <label className="inline-flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={item.nonStackable}
                    onChange={(event) => updatePackage(item.id, 'nonStackable', event.target.checked)}
                  />
                  Non-stackable
                </label>
              </div>
            </article>
          ))}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-slate-900 p-4 text-white">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-300">Total quantity</p>
              <p className="mt-1 text-2xl font-black">{packageCount} <span className="text-sm font-medium">packages</span></p>
            </div>
            <div className="rounded-xl bg-slate-900 p-4 text-white">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-300">Total weight</p>
              <p className="mt-1 text-2xl font-black">{totalWeight.toLocaleString()} <span className="text-sm font-medium">kg</span></p>
            </div>
          </div>
        </section>
      );
    }

    if (step === 2) {
      const isAirSea = /air|sea/i.test(serviceName);
      const hasCommercialInvoice = form.commercialInvoiceIncluded === 'Yes';
      return (
        <div className="space-y-5">
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <SectionTitle>Value, Currency & Protection</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-2">
              {renderInput('declaredValue', 'Declared Value', false, 'number')}
              <SelectField label="Currency" value={form.currency || 'AUD'} onChange={(value) => setField('currency', value)} options={['AUD', 'NZD', 'USD', 'GBP', 'EUR', 'Other']} />
              {renderInput('warranty', 'Warranty Coverage Amount', false, 'number', '0', '0.01')}
              <SelectField label="All Duties" value={form.allDuties || 'false'} onChange={(value) => setField('allDuties', value)} options={['false', 'true']} />
            </div>
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <SectionTitle>Dangerous Goods</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField label="Dangerous Goods" value={form.dangerousGoods || 'false'} onChange={(value) => setField('dangerousGoods', value)} options={['false', 'true']} />
              {form.dangerousGoods === 'true' && (
                <>
                  <SelectField label="Lithium Batteries" value={form.lithiumBatteries || 'No'} onChange={(value) => setField('lithiumBatteries', value)} options={['No', 'Yes']} />
                  {renderInput('dangerousGoodsDetails', 'Other Dangerous Goods Details', true)}
                </>
              )}
            </div>
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <SectionTitle>Invoice & Trade Details</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-2">
              {renderInput('incoterms', 'Incoterms')}
              <SelectField label="Commercial Invoice" value={form.commercialInvoiceIncluded || 'No'} onChange={(value) => setField('commercialInvoiceIncluded', value)} options={['No', 'Yes']} />
              {hasCommercialInvoice && (
                <>
                  {renderInput('commercialInvoice', 'Commercial Invoice Reference')}
                  {renderInput('reasonForExport', 'Reason for Export')}
                  {renderInput('importerTaxId', 'Importer Tax ID')}
                  {renderInput('countryOfOrigin', 'Country of Origin')}
                  {renderInput('hsTariffCode', 'HS Tariff Code')}
                  <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                    Invoice Items
                    <textarea value={form.invoiceItems || ''} onChange={(event) => setField('invoiceItems', event.target.value)} rows={2} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
                  </label>
                  <SelectField label="Remove Commercial Invoice" value={form.removeCommercialInvoice || 'false'} onChange={(value) => setField('removeCommercialInvoice', value)} options={['false', 'true']} />
                </>
              )}
            </div>
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <SectionTitle>Delivery & Services</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField label="Carbon Neutral" value={form.carbonNeutral || 'false'} onChange={(value) => setField('carbonNeutral', value)} options={['false', 'true']} />
              <SelectField label="Delivery Signature Type" value={form.deliverySignatureType || 'None'} onChange={(value) => setField('deliverySignatureType', value)} options={['None', 'Signature', 'Authority to Leave']} />
              {renderInput('notificationReceiver', 'Notification Receiver (email/phone)')}
              {renderInput('deliveryDate', 'Requested Delivery Date', false, 'date')}
              <SelectField label="Paperless" value={form.paperless || 'false'} onChange={(value) => setField('paperless', value)} options={['false', 'true']} />
              <SelectField label="Timeslot Booking" value={form.timeslotBooking || 'false'} onChange={(value) => setField('timeslotBooking', value)} options={['false', 'true']} />
              {isAirSea && renderInput('airSeaDepot', 'Air / Sea Depot Details')}
              {isAirSea && (
                <label className="block text-sm font-semibold text-slate-700">
                  Paperwork upload
                  <input type="file" onChange={(event) => setField('paperworkFile', event.target.files?.[0]?.name || '')} className="mt-1.5 block w-full text-sm font-normal text-slate-600" />
                  {form.paperworkFile && <span className="mt-1 block text-xs text-slate-500">{form.paperworkFile} (name only in local mock)</span>}
                </label>
              )}
              <SelectField label="Stackable" value={form.stackable || 'true'} onChange={(value) => setField('stackable', value)} options={['true', 'false']} />
              <SelectField label="Booking Package Type" value={form.bookingPackageType || 'NonDocuments'} onChange={(value) => setField('bookingPackageType', value)} options={['NonDocuments', 'Documents']} />
            </div>
            {hasCommercialInvoice && (
              <p className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                Invoice-related fields are shown because invoice information is present.
              </p>
            )}
          </section>
        </div>
      );
    }

    return (
      <div className="space-y-5">
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <SectionTitle>Selected Carrier & Quote</SectionTitle>
          <div className="grid gap-4 sm:grid-cols-2">
            <SummaryValue label="Carrier" value={carrierName} />
            <SummaryValue label="Service" value={serviceName} />
            <SummaryValue label="Carrier Service ID" value={form.carrierServiceId || 'Not present in quote'} />
            <SummaryValue label="Quote Price" value={Number.isFinite(price) && price > 0 ? `$${price.toFixed(2)}` : 'Not provided'} />
          </div>
        </section>
        <div className="grid gap-4 md:grid-cols-2">
          <ReviewAddress title="Pickup" form={form} prefix="pickup" />
          <ReviewAddress title="Delivery" form={form} prefix="delivery" />
        </div>
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <SectionTitle>Collection Window</SectionTitle>
          <div className="grid gap-3 sm:grid-cols-2">
            <SummaryValue label="From" value={formatInputForOneWorld(form.collectionFromTime) || 'Not provided'} />
            <SummaryValue label="Until" value={formatInputForOneWorld(form.collectionUntilTime) || 'Not provided'} />
          </div>
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <SectionTitle>Packages & Goods</SectionTitle>
          <div className="space-y-2">
            {packages.map((item, index) => (
              <div key={item.id} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                <span className="font-bold">{item.quantity} × {item.type}</span>
                <span className="text-slate-600"> · {item.weight} kg · {item.length} × {item.width} × {item.height} cm</span>
                {item.options.length > 0 && <span className="block text-xs text-slate-500">{item.options.join(', ')}</span>}
                {item.nonStackable && <span className="block text-xs text-slate-500">Non-stackable</span>}
                {index === packages.length - 1 && <span className="sr-only">End package list</span>}
              </div>
            ))}
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <SummaryValue label="Total packages" value={String(packageCount)} />
            <SummaryValue label="Total weight" value={`${totalWeight.toLocaleString()} kg`} />
            <SummaryValue label="Goods description" value={form.description || 'Not provided'} />
          </div>
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <SectionTitle>Additional Options</SectionTitle>
          <div className="grid gap-3 sm:grid-cols-2">
            <SummaryValue label="Declared value" value={form.declaredValue ? `${form.currency} ${form.declaredValue}` : 'Not declared'} />
            <SummaryValue label="Dangerous goods" value={form.dangerousGoods === 'true' ? `Yes — ${form.dangerousGoodsDetails}` : 'No'} />
            <SummaryValue label="Warranty" value={`${form.currency || 'AUD'} ${form.warranty || '0'}`} />
            <SummaryValue label="Carbon neutral" value={form.carbonNeutral === 'true' ? 'Yes' : 'No'} />
            <SummaryValue label="Incoterms" value={form.incoterms || 'Not provided'} />
            <SummaryValue label="Paperless" value={form.paperless === 'true' ? 'Yes' : 'No'} />
          </div>
        </section>
        {isRealBooking ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-950">
              <p className="font-bold">Warning: Real Shipment & Carrier Charges</p>
              <p className="mt-1">
                Clicking <strong>Confirm Booking &amp; Ship</strong> will submit a real booking to One World Courier and may incur carrier charges. Please verify all addresses, package dimensions, weights, and options before proceeding.
              </p>
            </div>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm font-semibold text-slate-800">
              <input
                type="checkbox"
                checked={realConfirmed}
                onChange={(event) => setRealConfirmed(event.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-orange-600 focus:ring-orange-500"
              />
              <span>I have reviewed all shipment details and confirm this real booking with One World Courier.</span>
            </label>
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              <p className="font-bold">TEST ONLY — no carrier booking request will be sent</p>
              <p className="mt-1">This confirms a mock result and writes only to the local Firebase Emulator. The API request schema has not been verified from the original documentation.</p>
              <p className="mt-1">The preview contains the exact form values, including personal and address details.</p>
              <button
                type="button"
                onClick={showPayloadPreview}
                disabled={isLoadingPayloadPreview || !currentDraft}
                className="mt-3 rounded-lg border border-amber-800 px-3 py-2 text-sm font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-60"
              >
                {isLoadingPayloadPreview ? 'Preparing payload…' : 'View Final OWC API Payload'}
              </button>
              {payloadPreview && (
                <>
                  <button
                    type="button"
                    onClick={copyPayloadPreview}
                    className="mt-3 rounded-lg border border-slate-700 bg-white px-3 py-2 text-sm font-bold text-slate-800 hover:bg-slate-100"
                  >
                    Copy JSON
                  </button>
                  <pre className="mt-3 max-h-96 overflow-auto rounded-lg bg-slate-950 p-4 text-xs leading-5 text-slate-100">
                    <code>{payloadPreview}</code>
                  </pre>
                </>
              )}
            </div>
            <label className="block text-sm font-semibold text-slate-700">
              Mock response to test
              <select value={scenario} onChange={(event) => setScenario(event.target.value as MockScenario)} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-normal">
                <option value="success">Success — TEST-OWC-001</option>
                <option value="validation-error">Validation error response</option>
                <option value="api-error">API error response</option>
              </select>
            </label>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      {!isBookingPage && (
        <button
          type="button"
          onClick={() => navigate('/one-world-booking', {
            state: { quote, shipment, items, quoteIdentity }
          })}
          disabled={Boolean(booking) || bookingCompleted}
          className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:bg-emerald-600"
        >
          {booking || bookingCompleted ? <CheckCircle2 size={16} /> : <Truck size={16} />}
          <span>
            {booking
              ? (isRealBooking ? 'Booked' : 'OWC test saved')
              : bookingCompleted
                ? 'Booking completed'
                : 'Book Now'}
          </span>
          {!booking && !bookingCompleted && (
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ${isRealBooking ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-900'}`}>
              {isRealBooking ? 'REAL BOOKING MODE' : 'TEST MODE'}
            </span>
          )}
        </button>
      )}

      {!isRealBooking && mockPrice && (
        <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-center">
          <p className="text-[10px] font-black uppercase tracking-wide text-amber-900">{ONE_WORLD_MOCK_PRICE_LABEL}</p>
          <p className="mt-0.5 text-lg font-black text-amber-950">{formattedMockPrice}</p>
        </div>
      )}

      {isOpen && (
        <div
          className={isBookingPage
            ? 'min-h-[100dvh] w-full bg-slate-50'
            : 'fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-slate-950/60 p-2 sm:items-center sm:p-4'}
          role="presentation"
          onMouseDown={!isBookingPage ? (event) => {
            if (event.target === event.currentTarget && !isSubmitting) setIsOpen(false);
          } : undefined}
        >
          <section
            role={isBookingPage ? undefined : 'dialog'}
            aria-modal={isBookingPage ? undefined : true}
            aria-labelledby="owc-wizard-title"
            className={isBookingPage
              ? 'flex min-h-[100dvh] w-full flex-col bg-slate-50'
              : 'my-2 flex max-h-[96vh] w-full max-w-7xl flex-col overflow-hidden rounded-2xl bg-slate-50 shadow-2xl sm:my-0'}
          >
            <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 sm:px-6 sm:py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="rounded-lg bg-orange-100 p-2 text-orange-700"><Truck size={18} /></span>
                  <h2 id="owc-wizard-title" className="truncate text-lg font-black text-slate-900 sm:text-xl">One World Booking</h2>
                  {isRealBooking ? (
                    <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-emerald-800">REAL BOOKING MODE</span>
                  ) : (
                    <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-amber-800">TEST MODE</span>
                  )}
                </div>
                <p className="mt-1 hidden text-xs text-slate-500 sm:block">
                  {isRealBooking
                    ? 'Review and confirm shipment details to book with One World Courier'
                    : 'Review the shipment and prepare a mock-only booking record'}
                </p>
              </div>
              <button
                type="button"
                aria-label={isBookingPage ? 'Back to previous page' : 'Close booking wizard'}
                onClick={returnFromBookingPage}
                disabled={isSubmitting}
                className="inline-flex shrink-0 items-center gap-2 rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
              >
                {isBookingPage ? <><ArrowLeft size={18} /><span className="text-sm font-bold">Back</span></> : <X size={19} />}
              </button>
            </header>

            {booking ? (
              <div className="overflow-y-auto p-4 sm:p-6">
                {isRealBooking ? (
                  <div className="mx-auto max-w-4xl space-y-5">
                    <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-950 sm:p-6">
                      <div className="flex items-start gap-3">
                        <CheckCircle2 className="mt-0.5 shrink-0 text-emerald-600" size={28} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-xl font-black">Booking confirmed</h3>
                            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-emerald-800">
                              {booking.Created === true ? 'Successful · Confirmed' : 'Status not available'}
                            </span>
                          </div>
                          <p className="mt-1 text-sm text-emerald-900">
                            One World Courier accepted this booking. The confirmation has been saved to CRM.
                          </p>
                          <div className="mt-5 grid min-w-0 gap-3 sm:grid-cols-2">
                            {[
                              { label: 'OWC Booking Reference', value: bookingReference },
                              { label: 'Tracking Number', value: trackingNumber || 'Pending' }
                            ].map(({ label, value }) => (
                              <div key={label} className="min-w-0 rounded-xl border border-emerald-200 bg-white/80 p-3">
                                <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-800">{label}</p>
                                <p className="mt-1 break-all font-mono text-lg font-black text-emerald-950">{value}</p>
                              </div>
                            ))}
                          </div>
                          <dl className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
                            <SummaryValue label="OWC Number" value={owcNumber} />
                            <SummaryValue label="Carrier Tracking Number" value={carrierTrackingNumber || 'Not available'} />
                          </dl>
                        </div>
                      </div>
                    </section>

                    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <SummaryValue label="Service" value={confirmedService} />
                      <SummaryValue label="Quoted price" value={formattedQuoteAmount} />
                      <SummaryValue label="Booking date" value={formattedBookingDate} />
                      <SummaryValue label="CRM booking ID" value={bookingDocumentId || 'Not available'} />
                    </section>

                    <section className="grid gap-4 md:grid-cols-2">
                      <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
                        <h3 className="text-sm font-black text-slate-900">Pickup</h3>
                        <p className="mt-2 break-words text-sm font-semibold text-slate-700">
                          {confirmedDraft ? formatBookingAddress(
                            confirmedDraft.pickup,
                            form.pickupAddress2,
                            form.pickupAddress3,
                            form.pickupCountry
                          ) : 'Not available'}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          {[form.pickupFirstName, form.pickupLastName].filter(Boolean).join(' ') || confirmedDraft?.pickup.contact || 'Not available'}
                          {confirmedDraft?.pickup.phone ? ` · ${confirmedDraft.pickup.phone}` : ''}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">Collection: {confirmedDraft?.collectionFromTime || 'Not available'}</p>
                        {confirmedDraft?.pickup.instructions && <p className="mt-1 break-words text-xs text-slate-500">Instructions: {confirmedDraft.pickup.instructions}</p>}
                      </div>
                      <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
                        <h3 className="text-sm font-black text-slate-900">Delivery</h3>
                        <p className="mt-2 break-words text-sm font-semibold text-slate-700">
                          {confirmedDraft ? formatBookingAddress(
                            confirmedDraft.delivery,
                            form.deliveryAddress2,
                            form.deliveryAddress3,
                            form.deliveryCountry
                          ) : 'Not available'}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          {[form.deliveryFirstName, form.deliveryLastName].filter(Boolean).join(' ') || confirmedDraft?.delivery.contact || 'Not available'}
                          {confirmedDraft?.delivery.phone ? ` · ${confirmedDraft.delivery.phone}` : ''}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">Delivery date: {confirmedDraft?.deliveryDate || 'Not available'}</p>
                        {confirmedDraft?.delivery.instructions && <p className="mt-1 break-words text-xs text-slate-500">Instructions: {confirmedDraft.delivery.instructions}</p>}
                      </div>
                    </section>

                    <section className="rounded-xl border border-slate-200 bg-white p-4">
                      <h3 className="text-sm font-black text-slate-900">Shipment details</h3>
                      <p className="mt-1 text-sm text-slate-600">{confirmedDraft?.description || 'Not available'}</p>
                      {confirmedDraft?.items.length ? (
                        <div className="mt-3 divide-y divide-slate-100">
                          {confirmedDraft.items.map((item, index) => (
                            <div key={`${item.type}-${index}`} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 text-sm">
                              <span className="font-semibold text-slate-800">{item.quantity} × {item.type}</span>
                              <span className="text-slate-600">
                                {item.weight} kg · {item.length} × {item.width} × {item.height} cm
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : <p className="mt-2 text-sm text-slate-500">Package details not available.</p>}
                    </section>

                    <section className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4">
                      <h3 className="text-sm font-black text-slate-900">Shipment tracking</h3>
                      <p className="mt-1 break-all font-mono text-sm font-bold text-indigo-900">
                        {trackingReference || 'Tracking reference not available'}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {trackShipmentUrl ? (
                          <a
                            href={trackShipmentUrl}
                            target={carrierTrackingUrl ? '_blank' : undefined}
                            rel={carrierTrackingUrl ? 'noopener noreferrer' : undefined}
                            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700"
                          >
                            <Truck size={15} /> Track Shipment
                          </a>
                        ) : (
                          <button type="button" disabled className="inline-flex items-center gap-2 rounded-lg bg-slate-200 px-4 py-2.5 text-sm font-bold text-slate-500">
                            <Truck size={15} /> Tracking reference not available
                          </button>
                        )}
                        {bookingDocumentId && (
                          <a href={`/tracking?jobId=${encodeURIComponent(bookingDocumentId)}`} className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">
                            View CRM shipment record
                          </a>
                        )}
                      </div>
                      {!carrierTrackingUrl && trackingReference && (
                        <p className="mt-2 text-xs text-slate-500">
                          Opens CRM Job Tracking with the carrier-returned reference.
                        </p>
                      )}
                    </section>

                    <section className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="font-bold text-slate-900">Booking documents</h3>
                          <p className="mt-1 text-xs text-slate-500">Documents are supplied by One World Courier.</p>
                        </div>
                        {owcNumber !== 'Not available' && (
                          <button
                            type="button"
                            onClick={() => void retrieveRealDocuments()}
                            disabled={isLoadingDocuments}
                            className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50"
                          >
                            {isLoadingDocuments ? 'Checking…' : documents.length ? 'Refresh documents' : 'Retrieve documents again'}
                          </button>
                        )}
                      </div>
                      {isLoadingDocuments && <p className="mt-3 text-sm text-slate-500">Retrieving available documents…</p>}
                      {!isLoadingDocuments && documents.length === 0 && (
                        <p role={documentsError ? 'status' : undefined} className="mt-3 text-sm text-slate-600">
                          {documentsError || 'Booking confirmed. Documents are not yet available from One World.'}
                        </p>
                      )}
                      {documents.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {documents.map((document, index) => (
                            <button
                              key={`${document.fileName}-${index}`}
                              type="button"
                              onClick={() => downloadDocument(document)}
                              disabled={!document.Base64 && !document.url}
                              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold text-slate-700 disabled:opacity-50"
                            >
                              <Download size={15} /> {getDocumentButtonLabel(document.fileName)}
                            </button>
                          ))}
                        </div>
                      )}
                    </section>

                    <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
                      <button type="button" onClick={returnFromBookingPage} className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white">
                        {isBookingPage ? 'Back to Quotes' : 'Close / Return to Quotes'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mx-auto max-w-3xl space-y-5">
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-950">
                    <div className="flex items-start gap-3">
                      <CheckCircle2 className="mt-0.5 shrink-0 text-emerald-600" size={24} />
                      <div>
                        <h3 className="text-lg font-black">{isRealBooking ? 'Booking confirmed' : 'Test booking simulated'}</h3>
                        <p className="mt-1 text-sm">
                          {isRealBooking
                            ? 'Your shipment has been booked with One World Courier and saved to My Jobs.'
                            : 'This is a local test fixture only. No shipment was booked with One World.'}
                        </p>
                        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                          <SummaryValue label={isRealBooking ? 'Booking reference' : 'Test reference'} value={booking.BookingReference || 'Not returned'} />
                          <SummaryValue label={isRealBooking ? 'Tracking number' : 'Test tracking'} value={booking.CarrierTrackingNumber || 'Not returned'} />
                          <SummaryValue label={isRealBooking ? 'OWC number' : 'Test OWC number'} value={booking.OwcNumber || 'Not returned'} />
                          {!isRealBooking && (
                            <SummaryValue label={ONE_WORLD_MOCK_PRICE_LABEL} value={formattedMockPrice} />
                          )}
                        </dl>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <a href="/freight-jobs" className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white">View My Jobs · {jobRef}</a>
                    <a href="/tracking" className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">View Job Tracking</a>
                  </div>
                  <section className="rounded-xl border border-slate-200 bg-white p-4">
                    <h3 className="font-bold text-slate-900">{isRealBooking ? 'Shipping labels & documents' : 'Test booking documents'}</h3>
                    {isLoadingDocuments && (
                      <p className="mt-2 text-sm text-slate-500">
                        {isRealBooking ? 'Loading shipping documents…' : 'Loading local mock documents…'}
                      </p>
                    )}
                    {documentsError && <p role="alert" className="mt-2 text-sm text-rose-700">{documentsError}</p>}
                    {!isLoadingDocuments && !documentsError && documents.length === 0 && isRealBooking && (
                      <p className="mt-2 text-sm text-slate-500">No documents were returned for this booking yet.</p>
                    )}
                    {documents.map((document) => (
                      <button key={document.fileName} type="button" onClick={() => downloadDocument(document)} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold text-slate-700">
                        <Download size={15} /> Download {document.fileName}
                      </button>
                    ))}
                    {!isRealBooking && (
                      <p className="mt-2 text-xs text-slate-500">Mock documents are fixtures and are not carrier labels or shipment paperwork.</p>
                    )}
                  </section>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="border-b border-slate-200 bg-white px-3 py-3 sm:px-6 sm:py-4">
                  <ol className="grid grid-cols-4 gap-1 sm:gap-3">
                    {STEPS.map(({ title, icon: Icon }, index) => {
                      const complete = index < step;
                      const active = index === step;
                      return (
                        <li key={title} className="min-w-0">
                          <div className={`flex items-center gap-1.5 sm:gap-2 ${active ? 'text-orange-700' : complete ? 'text-emerald-700' : 'text-slate-400'}`}>
                            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${active ? 'bg-orange-100' : complete ? 'bg-emerald-100' : 'bg-slate-100'}`}>
                              {complete ? <Check size={15} /> : <Icon size={15} />}
                            </span>
                            <span className="hidden truncate text-xs font-bold sm:block">{title}</span>
                            <span className="truncate text-[10px] font-bold sm:hidden">{index + 1}. {title.split(' ')[0]}</span>
                          </div>
                          <div className={`mt-2 h-1 rounded-full ${active ? 'bg-orange-500' : complete ? 'bg-emerald-500' : 'bg-slate-100'}`} />
                        </li>
                      );
                    })}
                  </ol>
                </div>

                <div className={isBookingPage
                  ? 'grid flex-1 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px]'
                  : 'grid min-h-0 min-w-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px]'}>
                  <main className="min-w-0 p-3 sm:p-5 lg:p-6">
                    <div className="mb-4 flex items-center justify-between">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-widest text-orange-700">Step {step + 1} of 4</p>
                        <h3 ref={stepHeadingRef} tabIndex={-1} className="mt-1 text-xl font-black text-slate-900">{STEPS[step].title}</h3>
                      </div>
                      {step === 3 && (
                        <button type="button" onClick={() => setStep(0)} className="text-sm font-bold text-orange-700 hover:text-orange-800">Edit details</button>
                      )}
                    </div>

                    {draftResult.error && <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{draftResult.error}</p>}
                    {modeLoadError && <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm font-medium text-rose-700">{modeLoadError}</p>}
                    {missingRealCredentials && (
                      <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-800">
                        One World API credentials (<code>ONEWORLD_API_KEY</code>) are missing on the backend server. Configure them before submitting a real booking.
                      </p>
                    )}
                    {errorMessage && <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm font-medium text-rose-700">{errorMessage}</p>}
                    {bookingCompleted && !booking && (
                      <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-900">
                        A booking was already completed for this quote in this browser session. Review My Jobs before attempting another booking.
                      </p>
                    )}
                    {step === 3 && validationErrors.length > 0 && (
                      <div role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
                        {validationErrors.join(' ')}
                      </div>
                    )}
                    {renderStep()}

                    <footer className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                      <button type="button" onClick={() => step === 0 ? returnFromBookingPage() : setStep((value) => value - 1)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">
                        {step === 0 && !isBookingPage ? <X size={16} /> : <ArrowLeft size={16} />}
                        {step === 0 ? (isBookingPage ? 'Back to Quotes' : 'Cancel') : 'Back'}
                      </button>
                      {step < 3 ? (
                        <button type="button" onClick={() => {
                          const errors = validateStep(step);
                          if (errors.length) {
                            setErrorMessage(errors.join(' '));
                            return;
                          }
                          setErrorMessage('');
                          setStep((value) => value + 1);
                        }} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-slate-800">
                          Continue <ArrowRight size={16} />
                        </button>
                      ) : (
                        <button type="button" onClick={(event) => {
                          const formElement = event.currentTarget.closest('[role="dialog"]')?.querySelector('form');
                          if (formElement) formElement.requestSubmit();
                          else {
                            const errors = [...validateStep(0), ...validateStep(1), ...validateStep(2)];
                            if (errors.length) {
                              setErrorMessage(errors.join(' '));
                              setStep(0);
                            } else {
                              const fakeEvent = { preventDefault() {} } as FormEvent<HTMLFormElement>;
                              void submitBooking(fakeEvent);
                            }
                          }
                        }} disabled={isSubmitting || isLoadingMode || Boolean(modeLoadError) || missingRealCredentials || validationErrors.length > 0 || (isRealBooking && !realConfirmed)} className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-5 py-2.5 text-sm font-black text-white shadow-sm hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50">
                          {isSubmitting ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                          {isRealBooking ? 'Confirm Booking & Ship' : 'Confirm Booking · TEST'}
                        </button>
                      )}
                    </footer>
                  </main>

                  <aside className="min-w-0 overflow-visible border-t border-slate-200 bg-white p-4 sm:p-5 lg:border-l lg:border-t-0">
                    <div className="min-w-0">
                      <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-2">
                        <h3 className="min-w-0 break-words font-black text-slate-900">Booking Summary</h3>
                        <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-black uppercase ${isRealBooking ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                          {isRealBooking ? 'REAL BOOKING MODE' : 'TEST MODE'}
                        </span>
                      </div>
                      <div className="rounded-xl bg-slate-900 p-4 text-white">
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-300">{carrierName}</p>
                        <p className="mt-1 font-black">{serviceName}</p>
                        <p className="mt-2 break-all text-xs text-slate-300">Service ID: {form.carrierServiceId || 'Not provided'}</p>
                        <p className="mt-4 text-2xl font-black">
                          {!isRealBooking && mockPrice
                            ? formattedMockPrice
                            : Number.isFinite(price) && price > 0
                              ? `$${price.toFixed(2)}`
                              : '—'}
                        </p>
                        <p className="text-xs text-slate-400">
                          {isRealBooking ? 'Quote price · not recalculated' : ONE_WORLD_MOCK_PRICE_LABEL}
                        </p>
                      </div>
                      <div className="mt-4 space-y-3">
                        <SummaryValue label="Pickup" value={`${form.pickupCity || '—'}, ${form.pickupState || '—'} ${form.pickupPostcode || ''}`} />
                        <SummaryValue label="Delivery" value={`${form.deliveryCity || '—'}, ${form.deliveryState || '—'} ${form.deliveryPostcode || ''}`} />
                        <SummaryValue label="Collection" value={formatInputForOneWorld(form.collectionFromTime) || 'Not set'} />
                        <div className="grid grid-cols-2 gap-3">
                          <SummaryValue label="Packages" value={String(packageCount)} />
                          <SummaryValue label="Weight" value={`${totalWeight.toLocaleString()} kg`} />
                        </div>
                        <SummaryValue label="Declared value" value={form.declaredValue ? `${form.currency} ${form.declaredValue}` : 'Not declared'} />
                        <SummaryValue label="Options" value={[
                          form.dangerousGoods === 'true' && 'Dangerous goods',
                          form.carbonNeutral === 'true' && 'Carbon neutral',
                          form.paperless === 'true' && 'Paperless',
                          form.allDuties === 'true' && 'All duties'
                        ].filter(Boolean).join(', ') || 'No optional services'} />
                      </div>
                      <p className={`mt-4 rounded-lg border p-3 text-xs leading-relaxed ${isRealBooking ? 'border-slate-200 bg-slate-50 text-slate-700' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
                        {isRealBooking
                          ? 'Submitting this booking sends the shipment to One World Courier and saves the confirmed job to Firebase.'
                          : 'Local test only. No OWC carrier credentials, booking endpoint, or live documents endpoint are called.'}
                      </p>
                    </div>
                  </aside>
                </div>

                <form className="hidden" onSubmit={submitBooking}><button type="submit" /></form>
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function SummaryValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 overflow-visible">
      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-0.5 whitespace-normal break-words text-sm font-semibold text-slate-800">{value}</p>
    </div>
  );
}

function ReviewAddress({ title, form, prefix }: { title: string; form: WizardForm; prefix: 'pickup' | 'delivery' }) {
  const company = form[`${prefix}Company`] || '';
  const person = [form[`${prefix}FirstName`], form[`${prefix}LastName`]].filter(Boolean).join(' ');
  const address = [
    form[`${prefix}Address1`],
    form[`${prefix}Address2`],
    form[`${prefix}Address3`],
    [form[`${prefix}City`], form[`${prefix}State`], form[`${prefix}Postcode`]].filter(Boolean).join(' ')
  ].filter(Boolean).join(', ');
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="mb-3 flex items-center gap-2 font-black text-slate-900"><FileText size={16} className="text-orange-600" />{title}</h3>
      <p className="font-bold text-slate-800">{company || 'Company not provided'}</p>
      <p className="mt-1 text-sm text-slate-600">{person || 'Contact not provided'}</p>
      <p className="mt-1 text-sm text-slate-600">{address || 'Address not provided'}</p>
      <p className="mt-1 text-xs text-slate-500">{form[`${prefix}Phone`] || 'Phone not provided'} · {form[`${prefix}AddressType`] || 'Type not set'}</p>
      {form[`${prefix}Instructions`] && <p className="mt-2 text-xs text-slate-600">Instructions: {form[`${prefix}Instructions`]}</p>}
    </section>
  );
}
