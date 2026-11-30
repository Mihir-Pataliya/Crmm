function toIsoFromTwilioSecondsOrMs(value) {
  // Handles:
  // - string seconds
  // - number seconds
  // - Date
  // - Firestore Timestamp-like { seconds }
  if (value == null) return null;

  if (typeof value === 'object' && typeof value.seconds === 'number') {
    return new Date(value.seconds * 1000).toISOString();
  }

  if (typeof value === 'string') {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    // Heuristic: seconds if reasonable
    if (n > 1e11) return new Date(n).toISOString(); // ms
    return new Date(n * 1000).toISOString();
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    if (value > 1e11) return new Date(value).toISOString();
    return new Date(value * 1000).toISOString();
  }

  if (value instanceof Date) return value.toISOString();

  return null;
}

function formatDuration(seconds) {
  const safeSeconds = Math.max(0, parseInt(seconds || '0', 10) || 0);
  return new Date(safeSeconds * 1000).toISOString().substring(11, 19);
}

export {  toIsoFromTwilioSecondsOrMs, formatDuration  };

