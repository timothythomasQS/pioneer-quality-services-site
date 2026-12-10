# Employee Hub setup

The public homepage keeps its existing content and layout. Its only change is a favicon link. The employee application lives at `/employees/`; server endpoints live at `/api/`.

## Google sign-in

1. Open [Google Cloud Console](https://console.cloud.google.com/) with the company administrator account and select or create a project.
2. Open **Google Auth Platform**. Configure the app branding as **Pioneer Employee Hub**, including the support and developer contact email.
3. Choose **External** if employees will use personal Gmail addresses or accounts outside the company's Workspace organization. During testing, add each permitted account as a Google test user. For general employee access, publish the app to production. This application uses basic Google identity only, not Gmail or Drive permissions.
4. Under **Clients**, create an OAuth client with application type **Web application**.
5. Add these **Authorized JavaScript origins** (no trailing paths):
   - `https://www.pioneerqualityservicesllc.com`
   - `https://pioneerqualityservicesllc.com`
6. Copy the client ID, ending in `.apps.googleusercontent.com`. This popup-based Google Identity Services integration does not need a redirect URI or a client secret.

Google configuration and consent availability must be verified with a real sign-in before launch. Admin privileges do not come from the Google display name, browser tabs, or client-submitted role fields.

## Cloudflare Pages and D1

Existing account: `dab8fd2c05bf0f914f7a3b9aa7aaa67d`.

Existing Pages project: `pioneer-quality-services-site`.

1. Create a D1 database named `pioneer-employee-hub`.
2. Apply `migrations/0001_employee_hub.sql` once to this new database.
3. In the existing Pages project's production bindings, bind that database as **DB**.
4. Set production environment variables:
   - `GOOGLE_CLIENT_ID`: the Google OAuth Web client ID.
   - `ADMIN_EMAIL`: `TimothyThomas@pioneerqualityservicesllc.com`.
   - `NODE_VERSION`: `24`.
5. Set **Build command** to `npm run build`, **Build output directory** to `dist`, and **Root directory** to the repository root. Keep the production branch as `main`.
6. Deploy the commit containing the employee application. Cloudflare bundles the root `functions/` directory as Pages Functions. Do not publish the repository root as the static output; the build intentionally copies only public assets.
7. Verify `/api/config` reports `ready: true`, sign in as the administrator, and use **Employees → Invite employee** to allow each employee's Google email. Invitations grant access but do not send email automatically. Share `/employees/` with the employee.
8. Verify an invited employee sees **Company** and **My progress**, while the administrator also sees **Employees**. Check a submitted bid survives refresh and appears in the administrator's employee detail view.

A scoped API token with **Account → Cloudflare Pages → Edit** and **Account → D1 → Edit**, restricted to this account, permits automated setup. No DNS, registrar, or Google client-secret access is needed. Keep tokens outside the repository.

The helper `node scripts/configure-cloudflare.mjs <token-file> <google-client-id-file>` creates or reuses the named D1 database, initializes a new schema, and configures the existing production Pages project. It reads credentials from secure files and does not print them. It does not deploy code. It stops for conflicting database bindings or existing secret variables that require a careful manual merge.

Do not bind production D1 to public preview deployments. Use a separate database and Google client if authenticated previews are needed.

## Behavior and existing data

- Google identity is verified server-side with Google's public signing keys, the configured audience, issuer, signature algorithm, token age, and verified email claim.
- Only the configured administrator or an invited employee can first sign in. Account ownership uses Google's stable subject identifier. The initial admin email gets the admin role when its account is created; subsequent roles live in D1.
- Sessions use hashed random tokens, 12-hour expiry, and Secure/HttpOnly/SameSite cookies. Writes require a same-origin request.
- Employees get company aggregate counters and their own detailed records. Only admins can list employees or fetch another employee's bids, activity, notes, goals, and rewards.
- Submitting a bid adds one submission. Awarding it adds a won contract; completing it adds a completed contract. Repeated stage updates do not add duplicate counts. A recorded award is required before completion.
- Activities require a title, details, date, and amount. Bid revenue/profit is recorded separately from the estimated bid value. Goal checkboxes do not automatically credit financial or bid progress.
- Employee count comes from active accounts. Personal points derive from recorded milestones. Reward requests reserve points atomically; admins mark requests fulfilled.
- The old `contract-quest-goals-draft` local-storage value is untouched. If it exists, the hub offers a download. Old Tim/Brother totals are not automatically mapped to Google identities, and no browser-supplied totals are trusted by the server.
- Company reward ladders retain the supplied targets as plans, not payment authorizations. Per-browser reward customizations are retained only in the legacy backup.

## Development and checks

Use Node 24 or later. Run `npm ci`, `npm test`, and `npm run build`.

For local Cloudflare development, copy `wrangler.example.jsonc` to ignored `wrangler.jsonc`, replace the D1 ID, and put `GOOGLE_CLIENT_ID` and `ADMIN_EMAIL` in ignored `.dev.vars`. Apply migrations with `npm run db:migrate:local`, then run `npm run dev`. Add a separate local OAuth origin if testing real login locally; secure session cookies need a secure browser context.

Tests cover unauthenticated access, record isolation, admin permissions, bid validation, idempotent submissions, activity attribution, stage histories, personal notes/goals, reward balance enforcement, and expired/revoked sessions. These tests do not substitute for a production Google consent and sign-in check.


## Administrator maintenance and approvals

Apply `migrations/0004_governance.sql` after migrations 0001–0003 before deploying the governance release. Existing records retain their earlier approved status. New tasks, clocked work, bid stages, and activity records need a separate administrator review. Bid and time-correction reviews cannot be performed by their owner; a person who requests an edit cannot approve that edit either.

Admin → Employees → Make admin grants administrator access to an employee who has already signed in. Administrators cannot change their own role. Admin → Editable lists maintains task/work categories; Hub maintenance maintains page text, progress tracks, company reward groups and milestones, shop options, and ranks. Retiring options preserves record identities. Changing milestone thresholds can recalculate earned point totals; reward requests retain their original point cost.

The admin action log records privileged requests before execution and their outcome afterward. `started` means the outcome was not recorded (for example, an interrupted request); it does not certify success. Logging begins with this release, and the interface provides no edit/delete operation for log entries.

Linked goals use approved totals minus an optional starting baseline. Targets and descriptions can be maintained from the employee detail view. Work edits require review; planning goals and notes can be maintained directly and are logged.
