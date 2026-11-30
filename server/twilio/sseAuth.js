import {  requireFirebaseAuth  } from '../security.js';

/**
 * SSE: authorize by Firebase auth (preferred) or, in test/dev mode,
 * accept a header-based test identity (mirrors requireFirebaseAuth behavior).
 */
function requireSseAuth(req, res, next) {
  // Reuse same Firebase middleware
  return requireFirebaseAuth(req, res, next);
}

export {  requireSseAuth  };

