# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## Local Firebase emulators

Local Vite development uses the `demo-growthcrm-local` project and connects
Firestore, Authentication, and Storage to `127.0.0.1` on ports 8080, 9099,
and 9199. `npm run dev:all` forces the Node.js backend to use those same
emulators, even if the shell inherits `NODE_ENV=production`. Deployments use
the production project `growthcrm-xyz2026`.

Start the Firebase emulators and the CRM in separate terminals:

```sh
firebase emulators:start --project demo-growthcrm-local
npm run dev:all
```

The deployed production configuration continues to use `growthcrm-xyz2026`.
The Firebase CLI project alias defaults to the local demo project; use
`--project growthcrm-xyz2026` explicitly for production Firebase deployments.

## Customer portal

Admin and IT Admin users create customer records and Firebase Authentication
accounts together in Customer Management by entering the customer's name,
email, phone number, and password. Passwords are sent only to Firebase
Authentication and are never stored in Firestore. Customer login is available
at `/customer/login`, with the protected portal at `/customer/dashboard`.
Only Admin-created customer profiles bound to an active customer record can
use the portal. Admins can activate or deactivate accounts and set a new
password directly; there are no customer invitations, setup emails, or public
customer registration.

The portal embeds the existing Live Quoting shipment form and sends quote
searches through the authenticated `/api/customer/freight/quote` route. The
backend applies that customer's configured carrier/service margins and returns
only customer selling prices. Services without a saved margin are omitted.
Quote selections create requests in `customer_quote_requests` for Admin and
IT Admin follow-up; they do not book or dispatch freight. Internal quote and
booking routes reject customer-role accounts, and quote pricing tokens are
server-only.

Customer account provisioning requires Firebase Admin Auth and Firestore on
the backend. Deploy the updated `firestore.rules` with the application so
customer data and quote-request access use the matching role restrictions.

## One World Courier booking validation

The local One World Test Mode runs the same `buildRealBookingPayload` function
as Real Mode and validates that final payload before creating any simulated
success. Validation errors are returned by field and do not save a simulated
booking. Test Mode still uses only the local Firebase Emulator; it does not
submit a carrier booking request.

No OWC booking Swagger/OpenAPI schema or booking-validation response examples
were found in this repository. Therefore the validator distinguishes local
integration/form requirements from carrier-confirmed requirements: required
fields, date formats, item structure, address values, and numeric Warranty
checks follow the current booking form, payload builder, and real route. They
are not represented as a verified OWC schema. The integration currently maps
Warranty to a non-negative number, rounds numeric values to two decimal places,
and defaults it to `0`; the OWC-accepted range, nullability, and precision
limits could not be confirmed. Excess Warranty decimal precision is reported
as a warning rather than claimed as a carrier rejection.

The CRM's OWC payload mapping follows the field names in the supplied
checklist. The complete Request Body JSON itself was not present in the
conversation or repository, so OWC-specific types and optional/required
semantics beyond that checklist remain unverified. Optional payload values are
omitted unless the booking form supplies them. In Test Mode, “View Final OWC
API Payload” requests the exact server-built payload; it includes the current
form's contact and address data and can be copied to the clipboard.

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```
