const TIME_ZONE_BY_STATE = {
  ACT: 'Australia/Sydney',
  NSW: 'Australia/Sydney',
  NT: 'Australia/Darwin',
  QLD: 'Australia/Brisbane',
  SA: 'Australia/Adelaide',
  TAS: 'Australia/Hobart',
  VIC: 'Australia/Melbourne',
  WA: 'Australia/Perth'
};

function getPickupTimeZone(state, postcode) {
  const stateCode = String(state || '').trim().toUpperCase();
  if (TIME_ZONE_BY_STATE[stateCode]) return TIME_ZONE_BY_STATE[stateCode];

  const postcodeValue = String(postcode || '').trim();
  if (/^0[89]\d{2}$/.test(postcodeValue)) return 'Australia/Darwin';

  const postcodePrefix = postcodeValue.charAt(0);
  const timeZoneByPostcode = {
    '2': 'Australia/Sydney',
    '3': 'Australia/Melbourne',
    '4': 'Australia/Brisbane',
    '5': 'Australia/Adelaide',
    '6': 'Australia/Perth',
    '7': 'Australia/Hobart'
  };
  const timeZone = timeZoneByPostcode[postcodePrefix];
  if (!timeZone) {
    throw new Error('Cannot determine the OWC pickup timezone from the supplied state or postcode.');
  }
  return timeZone;
}

export function getNextOneWorldCollectionTime({ state, postcode } = {}, now = new Date()) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('A valid current date is required to calculate OWC collection time.');
  }

  const timeZone = getPickupTimeZone(state, postcode);
  const localDateParts = new Intl.DateTimeFormat('en-AU', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const dateParts = Object.fromEntries(localDateParts.map(({ type, value }) => [type, value]));
  const collectionDate = new Date(Date.UTC(
    Number(dateParts.year),
    Number(dateParts.month) - 1,
    Number(dateParts.day) + 1
  ));

  while (collectionDate.getUTCDay() === 0 || collectionDate.getUTCDay() === 6) {
    collectionDate.setUTCDate(collectionDate.getUTCDate() + 1);
  }

  const pad = (value) => String(value).padStart(2, '0');
  // OWC expects a local wall-clock value in dd/MM/yyyy HH:mm format, without an offset.
  return `${pad(collectionDate.getUTCDate())}/${pad(collectionDate.getUTCMonth() + 1)}/${collectionDate.getUTCFullYear()} 09:00`;
}
