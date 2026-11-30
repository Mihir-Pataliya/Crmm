const PAYLOAD_FIELDS = new Set([
  'CustomerRef', 'FromCompany', 'FromAddress', 'FromAirSeaDepotDetails', 'FromPerson',
  'FromInstructions', 'ToCompany', 'ReceiverEori', 'ToAddress', 'ToAirSeaDepotDetails',
  'ToPerson', 'ToInstructions', 'CollectionFromTime', 'CollectionUntilTime', 'Description',
  'CommercialInvoice', 'BookingPackageType', 'DangerousGoods', 'Warranty', 'DeclaredCurrency',
  'DeclaredValue', 'AllDuties', 'CarrierServiceId', 'NonstackableItems', 'MeasurementUnitsSet',
  'Items', 'CarbonNeutral', 'RemoveCommercialInvoice', 'DeliverySignatureType',
  'NotificationReceiver', 'DeliveryDate', 'Incoterms', 'Paperless'
]);

const ADDRESS_FIELDS = new Set([
  'CountryCode', 'Postcode', 'City', 'Province', 'AddressType', 'TailLiftRequired',
  'AddressLine1', 'AddressLine2', 'AddressLine3'
]);

const PERSON_FIELDS = new Set(['FirstName', 'LastName', 'EmailAddress', 'PhoneNumber']);
const ITEM_FIELDS = new Set([
  'PackageType', 'Quantity', 'Weight', 'Length', 'Width', 'Height',
  'BookingItemOptions', 'LithiumBatteries', 'OtherDgContents'
]);
const INVOICE_FIELDS = new Set([
  'ReasonForExport', 'ImporterTaxId', 'Items'
]);
const INVOICE_ITEM_FIELDS = new Set([
  'Description', 'CountryOfOriginCode', 'Value', 'Quantity', 'HsTariffCode'
]);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function receivedType(value) {
  if (value === null) return 'Null';
  if (Array.isArray(value)) return 'Array';
  if (typeof value === 'number' && !Number.isFinite(value)) return 'Non-finite Number';
  if (typeof value === 'string') return 'String';
  if (typeof value === 'boolean') return 'Boolean';
  if (typeof value === 'number') return 'Number';
  if (typeof value === 'object') return 'Object';
  return typeof value;
}

function addError(errors, field, message, expected, received, reason) {
  errors.push({ field, message, expected, received: receivedType(received), reason });
}

function checkKeys(record, allowed, prefix, errors) {
  for (const [field, value] of Object.entries(record)) {
    if (!allowed.has(field)) {
      addError(
        errors,
        prefix ? `${prefix}.${field}` : field,
        `Unexpected OWC field "${field}".`,
        Array.from(allowed).join(' | '),
        value,
        'The field is not in the supplied OWC field checklist.'
      );
    }
  }
}

function requireString(payload, field, errors, message = `${field} is required.`) {
  if (typeof payload[field] !== 'string' || !payload[field].trim()) {
    addError(errors, field, message, 'Non-empty String', payload[field], 'Required by the existing CRM booking form or real-route checks.');
  }
}

function validateDate(value, field, format, errors) {
  const pattern = format === 'date'
    ? /^(\d{2})\/(\d{2})\/(\d{4})$/
    : /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/;
  const match = typeof value === 'string' ? value.match(pattern) : null;
  if (!match) {
    addError(errors, field, `${field} must use ${format === 'date' ? 'dd/MM/yyyy' : 'dd/MM/yyyy HH:mm'} format.`, format, value, 'Expected format is based on the existing CRM form and collection-time helper, not a supplied OWC type schema.');
    return;
  }
  const [year, month, day, hour, minute] = format === 'date'
    ? [Number(match[3]), Number(match[2]), Number(match[1]), 0, 0]
    : [Number(match[3]), Number(match[2]), Number(match[1]), Number(match[4]), Number(match[5])];
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day || hour > 23 || minute > 59) {
    addError(errors, field, `${field} is not a valid date/time.`, format, value, 'Calendar or time components are out of range.');
  }
}

function validateObject(payload, field, allowedFields, errors) {
  if (!isRecord(payload[field])) {
    addError(errors, field, `${field} must be an object.`, 'Object', payload[field], 'The CRM maps this value to a nested object.');
    return null;
  }
  checkKeys(payload[field], allowedFields, field, errors);
  return payload[field];
}

function validateAddress(payload, field, errors) {
  const address = validateObject(payload, field, ADDRESS_FIELDS, errors);
  if (!address) return;
  for (const key of ['Postcode', 'City', 'Province', 'AddressLine1']) {
    if (typeof address[key] !== 'string' || !address[key].trim()) {
      addError(errors, `${field}.${key}`, `${field}.${key} is required by the CRM booking form.`, 'Non-empty String', address[key], 'The existing booking form requires full pickup and delivery addresses.');
    }
  }
  for (const key of ['CountryCode', 'AddressLine2', 'AddressLine3', 'AddressType']) {
    if (address[key] !== undefined && typeof address[key] !== 'string') {
      addError(errors, `${field}.${key}`, `${field}.${key} must be a string when supplied.`, 'String', address[key], 'Nested address field type follows the value emitted by the CRM form.');
    }
  }
  if (address.TailLiftRequired !== undefined && typeof address.TailLiftRequired !== 'boolean') {
    addError(errors, `${field}.TailLiftRequired`, `${field}.TailLiftRequired must be Boolean when supplied.`, 'Boolean', address.TailLiftRequired, 'The CRM form represents tail-lift selection as a Boolean.');
  }
}

function validatePerson(payload, field, errors) {
  const person = validateObject(payload, field, PERSON_FIELDS, errors);
  if (!person) return;
  for (const key of ['FirstName', 'LastName', 'PhoneNumber']) {
    if (typeof person[key] !== 'string' || !person[key].trim()) {
      addError(errors, `${field}.${key}`, `${field}.${key} is required by the CRM booking form.`, 'Non-empty String', person[key], 'The form requires first name, last name, and phone for each contact.');
    }
  }
  for (const key of ['FirstName', 'LastName', 'EmailAddress', 'PhoneNumber']) {
    if (person[key] !== undefined && typeof person[key] !== 'string') {
      addError(errors, `${field}.${key}`, `${field}.${key} must be a string when supplied.`, 'String', person[key], 'The CRM form supplies person details as text.');
    }
  }
}

function validateInvoice(payload, errors) {
  if (payload.CommercialInvoice === undefined) return;
  const invoice = validateObject(payload, 'CommercialInvoice', INVOICE_FIELDS, errors);
  if (!invoice) return;
  for (const field of ['ReasonForExport', 'ImporterTaxId']) {
    if (invoice[field] !== undefined && typeof invoice[field] !== 'string') {
      addError(errors, `CommercialInvoice.${field}`, `CommercialInvoice.${field} must be a string when supplied.`, 'String', invoice[field], 'Nested invoice field type follows the CRM input.');
    }
  }
  for (const field of ['Value', 'Quantity']) {
    if (invoice[field] !== undefined && (typeof invoice[field] !== 'number' || !Number.isFinite(invoice[field]))) {
      addError(errors, `CommercialInvoice.${field}`, `CommercialInvoice.${field} must be a finite number when supplied.`, 'Number', invoice[field], 'The field is numeric when the CRM has a numeric value.');
    }
  }
  if (invoice.Items !== undefined && (!Array.isArray(invoice.Items) || invoice.Items.some((item) => !isRecord(item)))) {
    addError(errors, 'CommercialInvoice.Items', 'CommercialInvoice.Items must be an array of objects when supplied.', 'Array<Object>', invoice.Items, 'The invoice item values must use object structure.');
  } else if (Array.isArray(invoice.Items)) {
    invoice.Items.forEach((item, index) => {
      const field = `CommercialInvoice.Items[${index}]`;
      checkKeys(item, INVOICE_ITEM_FIELDS, field, errors);
      for (const key of ['Description', 'CountryOfOriginCode', 'HsTariffCode']) {
        if (item[key] !== undefined && typeof item[key] !== 'string') {
          addError(errors, `${field}.${key}`, `${field}.${key} must be a string when supplied.`, 'String', item[key], 'The invoice item field is text when provided.');
        }
      }
      for (const key of ['Value', 'Quantity']) {
        if (item[key] !== undefined && (typeof item[key] !== 'number' || !Number.isFinite(item[key]))) {
          addError(errors, `${field}.${key}`, `${field}.${key} must be a finite number when supplied.`, 'Number', item[key], 'The invoice item field is numeric when provided.');
        }
      }
    });
  }
}

export function validateOneWorldBookingPayload(payload) {
  const errors = [];
  const warnings = [];
  if (!isRecord(payload)) {
    addError(errors, '$', 'The OWC booking payload must be an object.', 'Object', payload, 'The payload builder must return a JSON object.');
    return { valid: false, errors, warnings };
  }

  checkKeys(payload, PAYLOAD_FIELDS, '', errors);
  for (const field of ['CustomerRef', 'FromCompany', 'ToCompany', 'Description', 'CollectionFromTime', 'CollectionUntilTime']) {
    requireString(payload, field, errors);
  }

  if ((typeof payload.CarrierServiceId === 'string' && !payload.CarrierServiceId.trim()) ||
      payload.CarrierServiceId === undefined || payload.CarrierServiceId === null) {
    addError(errors, 'CarrierServiceId', 'CarrierServiceId must be the selected non-empty service ID.', 'Selected service identifier', payload.CarrierServiceId, 'The quote must provide the selected CarrierServiceId.');
  }
  if (typeof payload.CarrierServiceId !== 'string' && typeof payload.CarrierServiceId !== 'number') {
    addError(errors, 'CarrierServiceId', 'CarrierServiceId must be a string or number.', 'String | Number', payload.CarrierServiceId, 'The existing quote mapper preserves numeric IDs as numbers and other IDs as strings.');
  }
  if (typeof payload.CarrierServiceId === 'number' && !Number.isFinite(payload.CarrierServiceId)) {
    addError(errors, 'CarrierServiceId', 'CarrierServiceId must be finite.', 'Finite Number', payload.CarrierServiceId, 'Invalid numeric IDs cannot be sent.');
  }

  validateAddress(payload, 'FromAddress', errors);
  validateAddress(payload, 'ToAddress', errors);
  validatePerson(payload, 'FromPerson', errors);
  validatePerson(payload, 'ToPerson', errors);
  validateInvoice(payload, errors);

  if (payload.BookingPackageType !== undefined && typeof payload.BookingPackageType !== 'string') {
    addError(errors, 'BookingPackageType', 'BookingPackageType must be a string when supplied.', 'String', payload.BookingPackageType, 'The CRM booking form supplies this value as text.');
  }
  if (payload.DangerousGoods !== undefined && !['None', 'DangerousGoods'].includes(payload.DangerousGoods)) {
    addError(errors, 'DangerousGoods', 'DangerousGoods must use a supported OWC enum value.', 'None | DangerousGoods (enum values require Swagger confirmation)', payload.DangerousGoods, 'The CRM Boolean is mapped to string enum candidates; exact OWC values were not available in the repository.');
  }
  if (payload.Warranty !== undefined && (typeof payload.Warranty !== 'number' || !Number.isFinite(payload.Warranty) || payload.Warranty < 0)) {
    addError(errors, 'Warranty', 'Warranty must be a non-negative finite number.', 'Non-negative Number', payload.Warranty, 'The current CRM builder sends a numeric Warranty; OWC range and precision requirements were not provided.');
  } else if (typeof payload.Warranty === 'number' && Math.round(payload.Warranty * 100) !== payload.Warranty * 100) {
    warnings.push({
      field: 'Warranty',
      message: 'Warranty has more than two decimal places. The CRM builder rounds the value to two decimals; OWC precision requirements were not provided.',
      expected: 'At most two decimal places in the CRM payload builder',
      received: 'Number',
      reason: 'Local mapping behavior only; not a confirmed OWC limit.'
    });
  }
  if (payload.DeclaredCurrency !== undefined && typeof payload.DeclaredCurrency !== 'string') {
    addError(errors, 'DeclaredCurrency', 'DeclaredCurrency must be a string when supplied.', 'String', payload.DeclaredCurrency, 'The CRM currency control supplies text.');
  }
  if (payload.DeclaredValue !== undefined && (typeof payload.DeclaredValue !== 'number' || !Number.isFinite(payload.DeclaredValue) || payload.DeclaredValue < 0)) {
    addError(errors, 'DeclaredValue', 'DeclaredValue must be a finite non-negative number when supplied.', 'Non-negative Number', payload.DeclaredValue, 'The CRM declared-value control is numeric.');
  }
  for (const field of ['AllDuties', 'NonstackableItems', 'CarbonNeutral', 'RemoveCommercialInvoice', 'Paperless']) {
    if (payload[field] !== undefined && typeof payload[field] !== 'boolean') {
      addError(errors, field, `${field} must be Boolean when supplied.`, 'Boolean', payload[field], 'The CRM exposes this as a Boolean selection.');
    }
  }
  for (const field of ['FromAirSeaDepotDetails', 'FromInstructions', 'ToAirSeaDepotDetails', 'ToInstructions', 'ReceiverEori', 'DeliverySignatureType', 'NotificationReceiver', 'Incoterms']) {
    if (payload[field] !== undefined && typeof payload[field] !== 'string') {
      addError(errors, field, `${field} must be a string when supplied.`, 'String', payload[field], 'The corresponding CRM field is text.');
    }
  }

  if (!Array.isArray(payload.Items) || payload.Items.length === 0) {
    addError(errors, 'Items', 'Items must contain at least one package.', 'Non-empty Array', payload.Items, 'The CRM booking form requires at least one shipment package.');
  } else {
    payload.Items.forEach((item, index) => {
      const field = `Items[${index}]`;
      if (!isRecord(item)) {
        addError(errors, field, `${field} must be an object.`, 'Object', item, 'Each shipment item must be an object.');
        return;
      }
      checkKeys(item, ITEM_FIELDS, field, errors);
      if (typeof item.PackageType !== 'string' || !item.PackageType.trim()) {
        addError(errors, `${field}.PackageType`, `${field}.PackageType is required by the CRM package form.`, 'Non-empty String', item.PackageType, 'The package type comes from the CRM package selector.');
      }
      for (const key of ['Quantity', 'Weight', 'Length', 'Width', 'Height']) {
        const value = item[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
          addError(errors, `${field}.${key}`, `${field}.${key} must be a positive finite number.`, 'Positive Number', value, 'The CRM package form requires positive quantity, weight, and dimensions.');
        } else if (key === 'Quantity' && !Number.isInteger(value)) {
          addError(errors, `${field}.${key}`, `${field}.${key} must be a whole number.`, 'Positive Integer', value, 'Package quantity is entered as a count.');
        }
      }
      if (item.BookingItemOptions !== undefined && !Array.isArray(item.BookingItemOptions)) {
        addError(errors, `${field}.BookingItemOptions`, `${field}.BookingItemOptions must be an array when supplied.`, 'Array', item.BookingItemOptions, 'Options originate from the CRM item options collection.');
      }
      for (const key of ['LithiumBatteries', 'OtherDgContents']) {
        if (item[key] !== undefined && typeof item[key] !== 'string') {
          addError(errors, `${field}.${key}`, `${field}.${key} must be a string when supplied.`, 'String', item[key], 'The available CRM form value is text.');
        }
        if (payload.DangerousGoods === 'DangerousGoods' &&
            (typeof item.OtherDgContents !== 'string' || !item.OtherDgContents.trim())) {
          addError(errors, `${field}.OtherDgContents`, `${field}.OtherDgContents is required when dangerous goods are selected in the CRM form.`, 'Non-empty String', item.OtherDgContents, 'The existing booking form requires dangerous-goods details.');
        }
      }
    });
  }

  validateDate(payload.CollectionFromTime, 'CollectionFromTime', 'datetime', errors);
  validateDate(payload.CollectionUntilTime, 'CollectionUntilTime', 'datetime', errors);
  if (payload.DeliveryDate !== undefined) validateDate(payload.DeliveryDate, 'DeliveryDate', 'date', errors);

  if (typeof payload.CollectionFromTime === 'string' && typeof payload.CollectionUntilTime === 'string') {
    const timeValue = (value) => {
      const match = value.match(/^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/);
      return match
        ? Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]), Number(match[4]), Number(match[5]))
        : NaN;
    };
    const from = timeValue(payload.CollectionFromTime);
    const until = timeValue(payload.CollectionUntilTime);
    if (Number.isFinite(from) && Number.isFinite(until) && until < from) {
      addError(errors, 'CollectionUntilTime', 'CollectionUntilTime must be on or after CollectionFromTime.', 'Same or later local date/time', payload.CollectionUntilTime, 'The CRM booking form enforces this time-window order.');
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function groupOneWorldValidationErrors(errors) {
  return errors.reduce((grouped, error) => {
    if (!grouped[error.field]) grouped[error.field] = [];
    grouped[error.field].push(error.message);
    return grouped;
  }, {});
}
