# Roles & Permissions

Last reviewed: 2026-11-15

This page describes the authorisation model as it exists in code. It was written
by reading `app/Support/Authorization/AdminTier.php`, the `app/Http/Middleware/EnsureIs*.php`
gates, `routes/api.php`, and the `users` / RBAC tables in
`database/schema/mysql-schema.sql` — not from prior documentation. The source code
remains authoritative; where behaviour and this page disagree, the code is right
and this page is a bug.

Timebanking vocabulary varies between networks. Project NEXUS deliberately uses
generic role names so it can serve communities in any country; the first table
below maps the common UK terms onto them.

---

## The access levels

These are the owner's names for the levels (12 October 2026). Use them. The
older name "network administrator" for a tenant super admin is retired — it
appears only in historical records and in the names of some older test files.

| Level | What it reaches | Flags / role on `users` | Gate |
|---|---|---|---|
| member | own content | `role = 'member'` | — (default) |
| broker / coordinator | operational work in **own tenant** | `role = 'broker'` / `'coordinator'` | `app/Http/Middleware/EnsureIsBrokerOrAdmin.php` |
| tenant admin | **own tenant** | `role = 'admin'` (or `'tenant_admin'`), or legacy `is_admin = 1` | `app/Http/Middleware/EnsureIsAdmin.php` |
| tenant super admin | **own tenant + every tenant below it** in the hierarchy | `is_tenant_super_admin = 1`, on a tenant with `allows_subtenants = 1` | `EnsureIsAdmin`; super-admin panel tier A (`EnsureSuperPanelAccess`) |
| global super admin | **every tenant** (platform-wide) | `is_super_admin = 1` (or `role = 'super_admin'`) | `app/Http/Middleware/EnsureIsSuperAdmin.php` |
| global super admin with "god" status — on screen, the **platform team** | every tenant, plus the god-only actions and the [Platform team panel](#the-platform-team-panel-15-november-2026) | `is_god = 1` **and** `is_super_admin = 1` (see below) | `EnsureIsSuperAdmin`, plus `requireGod()` in `AdminSuperController`; `requireGodPlatformAdmin()` / middleware `platform-team` for the panel |

### The reach rule (owner, 12 October 2026)

> "A tenant super admin can administer all communities below it in the
> hierarchy, but not above it."

- A **tenant admin** acts on its own tenant only.
- A **tenant super admin** acts on its own tenant and on every tenant **below**
  it — children, grandchildren and so on. Never on a tenant above it (its
  parent), never on a tenant beside it (a sibling), never on an unrelated tree.
  "Below" is a prefix match on the materialised path `tenants.path`, anchored on
  the trailing slash so `/1/4/1/` can never match `/1/4/11/`.
- 🔴 **There is no special level for a tenant super admin on the master tenant
  (id 1).** It follows the same rule: it reaches tenants whose path is under
  `/1/`, and not a separate root such as `/3/`. Be aware that the super-admin
  panel creates new communities beneath tenant 1, so in production a tenant
  super admin on tenant 1 does reach most communities. Grant it there sparingly.
- A **global super admin** and a **god** account act on every tenant.

Until 12 October 2026 two other readings applied, and older code comments,
register entries and tests may still describe them: before 11 October a tenant
super admin on tenant 1 was treated as platform-wide (`master`); on 11 October
the reach below was removed entirely (own tenant only). Both are superseded by
the rule above.

### Where the rule is applied today — and where it is not yet

- **Super-admin panel:** applies the rule. A tenant super admin sees and acts on
  its own tenant and its sub-tenants (see "Hierarchy scoping" below).
- **The per-record predicate** `app/Support/Authorization/TenantAdminScope.php`
  (used by `EventPolicy` and other services to ask "is this actor an admin of
  this record's tenant?") applies the same rule: own tenant, plus descendants for
  a tenant super admin, failing closed on a missing path.
- **Ordinary admin screens (`/v2/admin/*`): applies the rule at the API.**
  Before any controller runs, the HTTP layer decides whether a signed-in account
  may work inside a tenant other than its own:
  `app/Support/Authorization/CrossTenantEntry.php`, called from
  `TenantContext` (tenant chosen by header, slug or custom domain) and
  `app/Http/Middleware/Authenticate.php` (`403 tenant_mismatch` /
  `token_tenant_mismatch`). A global super admin or god may enter any tenant for
  any request. A tenant super admin may enter a tenant **strictly below** its
  home tenant, and only for management requests
  (`CrossTenantEntry::isManagementRequest()`): `/api/v2/admin/*`; read-only
  `GET`/`HEAD /api/v2/users/me` and the member-directory search
  `GET /api/v2/users`; and the event organiser tools, views and changes alike (an
  explicit method + path list, `EVENT_ORGANISER_ROUTES`) — with a token issued
  for its home tenant. Since 15 Oct 2026 it may also **read** the member side
  there (`CrossTenantEntry::isVisitorReadRequest()`: `GET`/`HEAD` of `api/v2/*`
  and the navigation menus, minus `VISITOR_REFUSED_READS` — reads that write,
  export personal data, or create rows for the caller). Everything else
  (posting, messaging, wallet, registering for events) is still refused there,
  answered `403 visiting_manager_read_only`, so a parent tenant super admin
  manages and looks around a sub-community but never acts in it as a member.
  Looking around leaves no trace: view and download counters skip a visitor
  (`CrossTenantEntry::isVisitingNow()`), it never shows as online, and a read
  never creates its delegate (`actorMayActIn()` admits management requests
  only). A group opens for a visitor as it does for a member who has not joined
  it: its front page, not its member list or what is said inside
  (`GroupAccessService::canViewOverview()`). A god or global super admin may also
  list its members. Tenant
  admins, brokers and members are always pinned to their home tenant. Admin controllers that load "the acting admin" now load that account
  by id and check it with `CrossTenantEntry`/`TenantAdminScope`; the members and
  records being administered stay confined to the request's tenant.
- 🔴 **A manager from another community acts below as its DELEGATE** (owner,
  12 Oct 2026: "Go with option 3"). About 45 event tables record the acting
  account with a composite foreign key `(<actor column>, tenant_id) →
  users(id, tenant_id)`, so the database only accepts an actor of the record's
  own community. A tenant super admin from above — or the global super admin
  from any other community — therefore acts there through a `users` row of that
  community with `status = 'delegate'`
  (`app/Support/Authorization/ManagerDelegate.php`; link table
  `tenant_manager_delegates`): role admin, the manager's name, no password, a
  non-deliverable `@delegate.invalid` email. `CrossTenantEntry::activeActor()`
  and `BaseApiController::getActingUserId()` swap it in on event organiser
  requests; records then name the delegate.
  - It is **usable only while** the manager is still active and still admitted
    to that community (`ManagerDelegate::isUsable()`, checked on every use):
    revoking the flag stops it at once.
  - It **never signs in**: `Authenticate` refuses every status but `active`,
    and `TokenService` refuses to mint any token for one.
  - It **cannot be taken over**: database triggers
    (`trg_users_delegate_*_guard`) refuse a password, an email, role, community
    or platform-flag change, turning it into an ordinary account, and turning an
    ordinary account into one.
  - It is **not a member**: member-facing queries filter `status = 'active'`
    and never see it; the admin user list, admin user detail and member export
    exclude it. 🔴 Actor checks that read `status = 'active'` must use
    `ManagerDelegate::isActingAccount()` to accept it; a member being acted ON
    (registrant, ticket recipient, team member, attendee) must stay strictly
    `active` and in-community.
  - Personal data: the manager's name is copied into each community it changes
    something in — DPO register item DPO-11.
- **Signing in below.** Owner, 12 Oct 2026: "If a user tries to sign in to a
  community that they're not allowed to sign in to, it should sign them out. If
  they're allowed to sign in, they're allowed to sign in to manage those
  communities." `CrossTenantEntry::mayEnter()` is the same rule without a
  request: the global super admin anywhere, an admin-tier tenant super admin
  strictly below its home tenant. The login page of a sub-community finds such
  an account from above (login priority 4, after every existing match), and a
  refresh token keeps working in a tenant the account may enter. The React app
  no longer signs anyone out on a community switch, and no longer clears the
  stored session when it boots a different community: it asks
  `GET /v2/users/me` there (`COMMUNITY_CHANGED_EVENT`), and a `tenant_mismatch`
  answer ends the session (`visiting_manager_read_only` never does). A visiting
  tenant super admin (`isVisitingManager()`) may open member pages, under a
  permanent "visiting" banner (`VisitingManagerBanner`); pages about its own
  membership (dashboard, messages, wallet, notifications, settings, exchanges,
  matches, create/edit forms) send it to the community feed, and that
  community's member terms and onboarding are not asked of it.

### Flags each level needs

- **Tenant admin:** `role = 'admin'`. `is_admin` is legacy (see caveats) but is
  still honoured.
- **Tenant super admin:** `is_tenant_super_admin = 1`. The flag alone is enough —
  `AdminTier` accepts it without an admin role string, and that is how the grant
  endpoint writes it. It can only be granted on a tenant with
  `allows_subtenants = 1`.
- **Global super admin:** `is_super_admin = 1` (the god-only grant endpoint writes
  the flag only; `role = 'super_admin'` is also honoured).
- **God:** `is_god = 1` **and** `is_super_admin = 1`. 🔴 `is_god` on its own is
  not enough everywhere: the shared `BaseApiController::requireSuperAdmin()` —
  the first check on every super-admin panel endpoint — accepts
  `is_super_admin`, `is_tenant_super_admin` or a `super_admin`/`god` role
  string, but **not** the `is_god` flag. Conversely `requireGod()` reads only
  the `is_god` column, not `role = 'god'`. Give god accounts both flags. The
  Senior accounts page of the Platform team panel does that in one act since
  17 November 2026 (see
  [Adding and removing platform team members](#adding-and-removing-platform-team-members-17-november-2026)).

### A broker is not a junior administrator

This is the most commonly misread part of the model. `AdminTier::ROLES` contains
only `admin`, `tenant_admin`, `super_admin`, `god`. `AdminTier::OPERATIONAL_ROLES`
contains `broker` and `coordinator`, and `AdminTier::allows()` **explicitly returns
`false`** for them before it checks anything else — so a stray legacy admin flag on
a broker's row does not promote them.

Brokers are deliberately refused the generic `/v2/admin/*` surface (tenant
settings, federation controls, tenant CRUD). They get their own routes and their
own application.

**Every function of the broker application works for a broker** (owner decision,
2 October 2026). Where a broker page reuses an admin endpoint — safeguarding,
moderation settings, member notes, the vetting jurisdiction — that endpoint
admits `broker` (and, except for vetting decisions, `coordinator`) by role, with
no individual permission grant. If you add an endpoint to a broker page, put it in
the `broker-or-admin` route group and use `requireBrokerOrAdmin()` (or
`requireVettingDecisionMaker()` for vetting). The self-interest guards still
apply: a broker cannot act on a record about themselves or about someone they do
not outrank.

### What each tier adds

- **Member** — their own content, their own exchanges, their own wallet.
- **Broker / coordinator** — the community-operations role: approve members,
  moderate listings and content and the content-queue settings, approve
  exchanges that need broker sign-off, see members' safeguarding preferences and
  the flagged-message queue, manage safeguarding assignments, support and
  authority attestations and vetting (brokers also set the vetting
  jurisdiction; coordinators make no vetting decisions), keep member notes,
  adjust a member's balance. Scoped to one tenant.
- **Tenant admin** — everything a broker can do, plus tenant configuration:
  module and feature flags, categories, legal documents, registration policy,
  pages and branding. Scoped to one tenant. Cannot move users between tenants or
  grant platform privileges.
- **Tenant super admin** (`is_tenant_super_admin`) — a tenant admin of its own
  tenant which, through the super-admin panel, also administers every tenant
  below it in the hierarchy: see and edit those communities, deactivate them,
  create sub-communities, move members between its own tenant and the tenants
  below it, and log in as their members. Only grantable where the tenant has
  `allows_subtenants`. Accepted by `EnsureIsAdmin` and by the subtree tier of
  the super panel (`EnsureSuperPanelAccess`). **Not** accepted by
  `EnsureIsSuperAdmin` — a compromised tenant super admin cannot become a
  platform compromise. In the ordinary admin screens it is still held to its
  home tenant (see "Where the rule is applied today").
- **Global super admin** — platform-wide: tenant CRUD, moving users between any
  tenants, platform-wide federation controls, the whole super-admin panel.
- **God** — a global super admin with `is_god`. The break-glass tier: the only
  one with an unconditional allow, and the only one that can grant or revoke
  global super admin.

### Hierarchy scoping in the super-admin panel

The super-admin panel is not all-or-nothing. `app/Core/SuperPanelAccess.php`
resolves an access *level* and every cross-tenant action is checked against it:

| Who | Level | Scope |
|---|---|---|
| global super admin or god (`is_super_admin` / `is_god` / `role = 'super_admin'`\|`'god'`) | `master` | Platform-global, **wherever their account sits** |
| tenant super admin (`is_tenant_super_admin`) on a hub tenant (`allows_subtenants = 1`) — **including the master tenant, id 1** | `regional` | That tenant **and the tenants below it only** |
| anyone else | `none` | No panel |

`master` belongs to global super admins and god alone. A tenant super admin on
tenant 1 is `regional` like any other: before 11 October 2026 it was resolved to
`master` (every community), and that is no longer true.

`SuperPanelAccess::canAccessTenant()` implements the subtree test as a
materialised-path prefix match anchored on the trailing slash, and
`getScopeClause()` / `subtreeFilter()` give the equivalent `path LIKE ?`
predicate for list queries. A tenant above or beside the caller's own never
matches.

> 🔴 **`tenants.path` is nullable, and an empty prefix means EVERYTHING, not
> nothing.** `str_starts_with($x, '')` is `true` and `LIKE '%'` matches every row.
> A `regional` grant therefore REQUIRES a usable path: `getAccess()` refuses
> otherwise, `canAccessTenant()` and `getScopeClause()` fail closed, and
> `subtreeFilter()` exists so the six list call-sites cannot repeat the old
> fail-open idiom (`if (regional && !empty(path)) { filter }` applied **no** filter
> when the path was empty). Do not make the column `NOT NULL` — the path is set in
> a second UPDATE after insert, because it is built from the row's own id.
> Tests: `tests/Laravel/Feature/SuperAdmin/SubtreeBoundaryEmptyPathTest.php`.

### The panel has two tiers (2026-08-05)

Endpoints are split by **what the power reaches**, not by convenience:

| Tier | Gate | Contents |
|---|---|---|
| **A — subtree** | `super-panel` (`EnsureSuperPanelAccess`) | Tenant/user lists, hierarchy, dashboard, audit, and the tenant/user mutations — all of which confine themselves via `canAccessTenant()` or `subtreeFilter()`. Admits `master` **and** `regional`. |
| **B — platform only** | `super-admin` (`EnsureIsSuperAdmin`) | Platform revenue/pricing, external-federation kill switches, platform capabilities, provisioning queue, granting global super admin, and tenant delete/purge. `master` only — and since 15 November 2026 most of it is narrower still: see below. |

🔴 Two reasons something is in tier B, and both matter:

1. The power is platform-wide. Granting global super admin especially — that is
   the escape hatch out of one's own branch.
2. It is **not yet safe** for a regional caller. The billing endpoints read
   `tenant_id` from the request body and check only `requireSuperAdmin()`, with no
   `canAccessTenant()`. Add that check before ever moving one to tier A.

Tenant delete/purge stay in tier B by choice despite scoping correctly: they are
irreversible, and building a network needs create/move, not destroy.

🔴 **Tier B is mostly the platform team's since 15 November 2026.** The
platform-wide screens left the super admin panel for the
[Platform team panel](#the-platform-team-panel-15-november-2026), and the
endpoints only they call now ask for the platform team (`is_god` **and** super
admin) inside the controller, behind the `super-admin` route group: the
federation system controls and kill switches, platform billing and revenue,
platform capabilities, the provisioning queue, the translation key and the
regional analytics subscriptions. A global super admin who is not on the
platform team gets 403 from them. What a global super admin still reaches in
tier B is listed under "Left open on purpose" in that section, plus the
grant/revoke of global super admin, tenant purge and the identity fee, which
keep their own checks.

**Frontend.** `GET /v2/users/me` returns `super_panel_level`
(`master`/`regional`/`none`), resolved server-side — the UI must not infer it from
flags, because eligibility also depends on `allows_subtenants` and the path.
`SuperAdminRoute` admits both levels, and the panel now shows both the **same eight
pages** (dashboard, communities, hierarchy, users, bulk operations, audit log,
branch payments, branch plans).
`PlatformOnlyRoute` and the menu's tier-B sections no longer exist: the old
`/super-admin/...` addresses of the moved screens are redirects that send the
platform team to the new page and anyone else to the super admin home page.
Isolation is proven by
`tests/Laravel/Feature/SuperAdmin/RegionalPanelIsolationTest.php`.

**This is what keeps a tenant super admin inside its own branch.** A tenant
super admin sees and acts on its own tenant and the tenants below it, and
nothing else — not its parent, not a sibling. Moving a user is checked at
**both ends** — source tenant *and* destination tenant — in
`AdminSuperController::userMoveTenant()`, so a tenant super admin cannot move a
member out of, or into, a tenant outside its branch. The global super admin and
god (`master`) level is unrestricted by design.

> ⚠️ **The authorisation on moving a user is correct. What the move does to the
> member's data is not.** `User::moveTenant()` updates `users.tenant_id` and
> nothing else, so the member's balance travels with them while their transaction
> history, listings, group memberships and messages stay behind in the old tenant.
> See [DATABASE.md](DATABASE.md) and the caveat below before using this on real
> data.

### Self-dealing guards

Broker-tier actions carry conflict-of-interest checks in the controller, not just
the middleware: a broker cannot moderate content they are a party to, cannot
resolve a report they filed, and cannot approve a match they submitted. A broker
also cannot adjust their own balance. Regression tests live in
`tests/Laravel/Feature/Controllers/BrokerModerationAuthorizationTest.php` and
`BrokerMatchApprovalAuthorizationTest.php`.

---

## The Platform team panel (15 November 2026)

The people who run the whole installation have their own panel at
`/platform-team`, beside the admin, broker, partner and super admin panels. On
screen the tier is always called **"Platform team"** (owner, 15 November 2026).
The code keeps the names it had: `is_god`, `requireGod()`, `isGodUser()`.

**Who is on the platform team.** `users.is_god = 1` **and** super admin
(`is_super_admin = 1` or `role = 'super_admin'`). Both legs:

- `is_god` is the column. The role string `god` is not accepted.
- `is_tenant_super_admin` is not a platform super admin.
- A global super admin without `is_god` is **not** on the platform team.

#### Adding and removing platform team members (17 November 2026)

Until 17 November 2026 `users.is_god` could only be set in the database by
hand, and nothing recorded it. The owner asked for a place in the panel. It is
the **Senior accounts** page (`/platform-team/senior-accounts`), and these two
requests are the only web requests that write `users.is_god`
(`PlatformTeamMembershipService`):

| Request | What it does |
|---|---|
| `POST /v2/platform-team/senior-accounts/{id}/add-to-team` | Sets `is_god`. Sets `is_super_admin` too when the account is not a global super admin yet, so one act does both steps. Flags only: the role string is never touched (F-431). |
| `POST /v2/platform-team/senior-accounts/{id}/remove-from-team` | Clears `is_god` and nothing else. The account stays a global super admin; that is taken away in the super admin panel. |

The rules, all checked again inside the transaction on locked rows:

- **Platform team only**, twice (route middleware and the first statement of
  each method), and the lock is asked **before** the second sign-in step.
- **A recent second sign-in step** from the caller (`step-up`, checked again in
  the controller), then at most ten changes a minute.
- **The account being added is active and has two-step sign-in on**
  (`totp_enabled`). Refused with `PLATFORM_TEAM_ACCOUNT_NOT_ACTIVE` or
  `PLATFORM_TEAM_TWO_STEP_REQUIRED` (422).
- **Nobody removes themselves** (`PLATFORM_TEAM_CANNOT_REMOVE_SELF`), and the
  caller must still be on the team when the write happens. The caller's row and
  the account's row are locked together in id order, so two members removing
  each other at the same moment cannot both succeed. Together these mean this
  code can never leave the team empty.
- **Never** a manager's stand-in (`status = 'delegate'`), a deleted account or
  an erased one: those answer 404.
- **Every change is recorded** in `super_admin_audit_log` in the same
  transaction, under its own action type (`platform_team_added`,
  `platform_team_removed`; enum members added by migration
  `2026_11_17_110000`), plus `global_super_admin_granted` when the add also set
  that flag. If the record cannot be written, the change is rolled back. The
  Security page lists both.

On the page: "Add to the platform team" on a global super admin, "Remove from
the platform team" on a member (never on your own row), both ways to put a
half-set account right, and "Add someone", which finds any other account by its
whole email address through the Find an account request (so the search is
recorded, and the address is sent in the body). Every change asks first.

🔴 Still true: an edit made straight in the database is not recorded. Tests:
`PlatformTeamMembershipTest`, `SeniorAccountsPage.test.tsx`.

#### There is always at least one platform team member (17 November 2026)

Owner rule: the last platform team member cannot be deleted, erased or demoted,
by any route. "On the team" here is the definition above, on an account that is
neither deleted nor erased (`deleted_at` and `anonymized_at` both empty).

**The guarantee is in the database.** Two triggers on `users`
(`trg_users_last_platform_team_update_guard`, `…_delete_guard`; migration
`2026_11_17_120000`) refuse any write that would leave nobody: clearing
`is_god`, clearing super admin (the flag, or the role string when that is the
leg the account stands on), setting `deleted_at` or `anonymized_at`, or deleting
the row. They answer `platform_team_last_member`. This holds for every request,
every command and an edit made by hand, which a check in each controller could
not promise: the flags can be changed from at least eight places.

- One statement that would take every member off at once is refused whole.
- 🔴 The count of the other members inside the trigger is an ordinary read, on
  purpose. A locking read was built first and taken out the same day: it holds
  its locks until the transaction ends, and erasing an account is one long
  transaction, so erasing a member would have held up every new account on the
  platform. (`FOR UPDATE` is not possible at all: MariaDB refuses it on `users`
  from a trigger on `users`, error 1442.) What that leaves open: two different
  members taken off by two different transactions in the same instant can each
  see the other still in place. The Senior accounts page cannot do that (it
  locks both rows and re-checks the caller); the other routes could, in theory.
- 🔴 `status` is not part of it. Suspending or banning the last member is not
  refused: a bulk status update must never fail because of one row. A suspended
  account still counts as the one that is left.
- 🔴 A row removed by a cascading foreign key (a `tenants` row deleted) does not
  fire triggers. `TenantPurgeService` moves platform super admins to the parent
  community and deletes the rest with its own `DELETE`, so that path is safe.

**The same question asked early**, so a person is told why before anything is
emailed or erased: `PlatformTeam::isLastMember()`, answered with 422
`PLATFORM_TEAM_LAST_MEMBER` and `api.platform_team_last_member`, in
`AdminSuperController::userRevokeGlobalSuperAdmin()`,
`AdminUsersController::setGlobalSuperAdmin()` (when revoking) and `destroy()`
(before the "your account was deleted" email), and
`UsersController::deleteAccount()`. `GdprService::executeAccountDeletion()`
stops straight after its lock, before any file or record is removed; adding a
second member lets the erasure go ahead. A new place that deletes or demotes an
account needs no check to be safe, only to be polite.

🔴 Tests that take the only platform team account off the team now fail: give
the test a second member first. Tests: `LastPlatformTeamMemberTest`.

**Kept figures (16 November 2026).** Six read endpoints that count across every
community — `community-health`, `usage` (per month), `community-setup`,
`data-requests`, `legal-documents`, `push-notifications` (per `days`) — serve a
kept answer for up to five minutes (`App\Services\PlatformTeam\PlatformFiguresCache`),
30 seconds when any part was not available, and never a failed computation.
Each answer carries `generated_at`. `?refresh=1` works the figures out again and
replaces the kept answer, at most six times a minute per caller across the six
(`429` beyond that). The kept answer is shared by every platform team member:
it holds counts about communities, nothing about the person asking.

**One definition, three callers.**

| Where | What |
|---|---|
| `app/Support/Authorization/PlatformTeam.php` | `PlatformTeam::includes(int $userId)` reads the three columns from the database on every call |
| `BaseApiController::requireGodPlatformAdmin()` | the controller check; delegates to `PlatformTeam::includes()` |
| route middleware `platform-team` (`EnsureIsPlatformTeam`) | the same check for a route group |
| `react-frontend/src/lib/access.ts` `isPlatformTeamUser()` | the browser's mirror; decides whether the panel and its links are shown |

**The browser.** `react-frontend/src/platform-team/` holds the guard
(`PlatformTeamRoute`), the frame and the routes. The page components stay in
`src/admin/modules/` and are imported from there. Someone who is not on the
platform team and opens a panel address lands on their own panel: an admin on
`/admin`, a broker on `/broker`, a member on `/dashboard`, a signed-out visitor
on the login page. Every old `/admin/...` or `/super-admin/...` address of a
moved page is a redirect (`MovedToPlatformTeam`) that keeps the record id, the
query string and the fragment. From an old `/super-admin/...` address, someone
who is not on the platform team stays in the super admin panel, on its home
page. `GodOnlyRoute`, `GodPlatformRoute` and `PlatformOnlyRoute` no longer
exist.

**What is in it.** The pages the owner had restricted to the platform team in
the admin panel (menus, email settings and deliverability, performance, SEO
audit and redirects, the prerender engine, 404 tracking, search analytics,
plans, registration policy, cron jobs, the enterprise
dashboard, roles and permissions, monitoring, outbound webhooks, the matching
diagnostics, the Tests page), and the platform-wide half of the super admin
panel (the federation dashboard with its whitelist, partnerships and audit
pages — their endpoints platform team only, the whitelist and partnership
endpoints since 17 November 2026; the per-community federation page that stays
in the super admin panel shows that community's whitelist status and
partnerships read-only from its own scoped request — platform billing and revenue, the provisioning queue, pilot inquiries,
platform capabilities, the translation key, regional analytics subscriptions
and the national dashboard).

**The server.** A page in the panel is locked on the server, not only hidden:
every endpoint that only panel pages call starts with
`requireGodPlatformAdmin()`. A community admin, a global super admin who is not
on the platform team, and an account with `is_god` alone each get 403. The locks
are pinned one file per controller in
`tests/Laravel/Feature/Security/PlatformTeamLocks/`, each endpoint requested as
four accounts (`tests/Laravel/Concerns/ActsAsAccessTiers.php`).

**The panel's own endpoints.** Pages that moved in keep the `/v2/admin/...`
endpoints they always had. Endpoints written for the panel itself live under
`/v2/platform-team/`, in a route group behind the `platform-team` middleware,
and each controller method still calls `requireGodPlatformAdmin()`. The first
is the home page's `GET /v2/platform-team/health`
(`App\Services\PlatformTeam\PlatformHealthService`): health at a glance for
the whole installation. It reads tables with no community filter (scheduled
job logs, failed background jobs, the maintenance setting of every community),
which is correct only because nothing below the platform team can call it; it
sends counts and times, never the contents of a failed job. The second is
Failed background jobs (`GET /v2/platform-team/failed-jobs`, `POST …/{uuid}/retry`,
`DELETE …/{uuid}`; `FailedJobsService`): it lists each failed job by name, queue,
time and one line of the reason with email addresses masked, and never returns
the job's payload or stack trace, which can hold members' details. The third is
Phone app (`GET /v2/platform-team/phone-app`): who has the phone app in every
community, with the newest members named by display name and username and no
email addresses. Those figures used to be sent to any `is_god` account inside
the community admin's own request
(`GET /v2/admin/config/native-app/install-stats`); since 16 November 2026 that
request answers for the one community only, whoever asks. Since 16 November 2026
the Phone app reply also counts live phone-app sign-ins by app version
(`versions`, `version_not_recorded`): counts only, no member and no device. The
version is kept on the sign-in's `refresh_session_activity` row, taken from the
`X-Nexus-Mobile-Version` header only when it is a plain `1.2.3` version, and is
deleted with that row when a member is erased. The fourth is Senior
accounts (`GET /v2/platform-team/senior-accounts`; `SeniorAccountsService`):
every account that can administer more than one community, with its level
(platform team, global super admin, tenant super admin, or "platform-wide but
not on the team": the `is_god` flag or the old role string `god` without super
admin. 🔴 That last kind is not platform team membership and cannot open the
panel, but `SuperPanelAccess` and `CrossTenantEntry` both treat either mark as
platform-wide, so the page says so), home community,
last sign-in date, two-step on or off and whether it has a passkey. Since
17 November 2026 (owner) the page also adds an account to the platform team
and removes one: see
[Adding and removing platform team members](#adding-and-removing-platform-team-members-17-november-2026).
The list request itself only reads. The fifth is Security
(`GET /v2/platform-team/security`; `SecurityOverviewService`), also read-only:
senior access given and removed (`super_admin_audit_log`: the four grant and
revoke actions, plus `user_created` / `user_updated` / `user_moved` rows whose
before and after values show a super admin flag changing; `org_audit_log`:
`grant_` / `revoke_tenant_super_admin`, `grant_` / `revoke_global_super_admin`
and `admin_role_changed` to or from a platform role), admins signing
in as another member (`org_audit_log` rows `admin_user_impersonated`), counts
of failed sign-ins and how many senior accounts have two-step off. 🔴 The
failed sign-in totals (last hour, last 24 hours, communities with the most)
come from `sign_in_failure_hours`, one row per hour and community that
`RateLimiter::recordAttempt()` adds to on every failed email sign-in (counts
only; kept 90 days by `nexus:prune-logs`), and the page says since when it has
counted. They used to be read from `login_attempts`, which is not a record:
`RateLimiter` deletes its rows after 20 minutes and on a successful sign-in, so
the figures showed far less than they claimed (fixed 16 Nov 2026). Only the two
address figures still read `login_attempts`, and they are labelled "in the last
15 minutes". 🔴 It sends names and counts only: email addresses, IP
addresses, user agents and stored descriptions are never selected into the
response, and a section that cannot be read answers `available: false`
instead of an empty list. 🔴 Names are the account's name today, joined from
`users`, never the copy `super_admin_audit_log` keeps as text: erasure does
not scrub that copy. Platform team members added or removed on the Senior
accounts page are listed too (`platform_team_added` / `platform_team_removed`,
recorded since 17 November 2026). 🔴 A change to `users.is_god` made straight
in the database is still not recorded anywhere, so no page can show it, and
nothing before that date was recorded; nor is tenant super admin removed in bulk
when a community stops being a hub (`hub_toggled` names the community only). The sixth is Communities at a glance
(`GET /v2/platform-team/communities`; `CommunitiesAtAGlanceService`), also
read-only: every community against every optional feature and core module, on
or off, computed as `TenantContext::hasFeature()` / `hasModule()` compute it,
plus the features a platform-wide switch is currently holding off. It reads
no member data. Switches are still changed in each community's own admin
panel. The seventh is Notices (`GET`/`POST /v2/platform-team/notices`,
`PUT …/{id}`, `POST …/{id}/end`; `PlatformNoticeService`): the platform team
writes a short notice once and every community's admins see it as a band in
the admin panel and the super admin panel. The read side is deliberately a
different controller behind a different check:
`GET /v2/admin/platform-notices` and
`POST /v2/admin/platform-notices/{id}/dismiss` answer anyone who passes
`requireAdmin()`. 🔴 Not brokers or coordinators, and never members (owner,
16 November 2026). 🔴 `platform_notices` and `platform_notice_dismissals` are
platform-global: they have no `tenant_id`, on purpose, because a notice is
the same in every community. An admin is sent only what the band shows; who
wrote a notice goes to the platform team's list alone. Each write is also
recorded in `activity_log` with `tenant_id` NULL, so no community's admins can
read it there. Changing a notice's words, kind or link deletes its dismissal
rows, so it is shown again to everyone who closed it.

Find an account (`/platform-team/accounts`; `FindAccountService`,
16 November 2026) is the panel's one page that acts on a named member's
account. `POST /v2/platform-team/accounts/find` takes one whole email address
in the body and answers with every account that uses it, in any community
(`email = ?`, never `LIKE`; the column's collation makes capital letters not
matter). It sends name, community, status, role, senior level, last sign-in,
two-step, passkey and the number of open sign-ins, and does not send the
address back. 30 searches a minute per caller. 🔴 Each search writes one
`activity_log` row with `tenant_id` NULL (`platform_team_account_lookup`: the
ids found, never the address), and a search that cannot be recorded gives no
answer. `POST /v2/platform-team/accounts/{id}/sign-out` ends every sign-in of
one account through `TokenService::revokeAllTokensForUser($id,
'platform_team')`. It needs a reason (5 to 200 characters) and a recent second
sign-in step: the route carries `step-up` **after** the `platform-team` group
middleware, so an account below the platform team is refused by the lock and
is never asked for a code. 🔴 It writes one `org_audit_log` row
(`platform_team_signed_out_everywhere`) in the **target's** community, not the
caller's, in the same transaction as the sign-out: neither happens without the
other. 🔴 A manager's stand-in (`status = 'delegate'`) and an erased account
(`anonymized_at` set) are never found and cannot be signed out (404). 🔴 It
changes no password, role or access, and must not grow an action that does.

Access review (`/platform-team/access-review`; `AccessReviewService`,
16 November 2026) records, every so often, a decision for every senior account
as `SeniorAccountsService::list()` lists them: "keep" or "should be removed".
`GET /v2/platform-team/access-review` sends the current senior accounts (no
email address), the last ten reviews (who recorded each, by current name), and
the accounts marked "remove" in the newest review that are still senior.
`POST /v2/platform-team/access-review` takes `{decisions: [{user_id,
decision}], note?}` and needs a recent second sign-in step (`step-up` after
the `platform-team` group middleware, re-checked in the controller). The
server reads the senior list again and refuses (422
`ACCESS_REVIEW_LIST_CHANGED`) unless the decisions cover exactly that list,
once each. A review is due when there has never been one or the newest is more
than 90 days old; the home page card `access_review` says so. 🔴 Recording a
review changes nobody's access: access is removed in the super admin panel or,
for the platform team, in the database. 🔴 `senior_access_reviews` and
`senior_access_review_items` are platform-global (no `tenant_id`), hold ids
only (no name, no email), and are append-only by database trigger
(`trg_sar_*`, `trg_sari_*`); they have no foreign key to `users`, so an erased
or removed account is shown without a name rather than blocking the erasure.
The Security page lists these sign-outs (who, whom, which community, when) in
its `sign_outs` section; the reason is not sent there.

Community health (`GET /v2/platform-team/community-health`;
`CommunityHealthService`, 16 November 2026) is read-only: one row of counts
per community (members, members active in the last 30 days, new members,
exchanges this month and last month, hours, new listings, the most recent
sign-in time) and whether the community is quiet. The member, active and
exchange definitions are copied from `AdminDashboardController::stats()` /
`exchangeWhere()`, and a test pins both to the same numbers for one
community; managers' stand-ins (`status = 'delegate'`) are not counted here.
🔴 Counts only: no member's name, email or id is selected into the response.
A figure that cannot be read is null and named in `unavailable`, never zero.

Community setup (`GET /v2/platform-team/community-setup`;
`CommunitySetupChecklistService`, 16 November 2026) is read-only: for the 200
newest communities (`truncated` says when there are more), the community
admin's own "Make it yours" count (`CommunitySetupService::status($id, false)`,
so no logo file is opened), whether `tenants.domain` is set and is not a
platform address (equal to or below a host in `tenancy.platform_hosts`,
`platform_app_hosts` or `platform_accessible_hosts`), whether an accessible
address is set, whether the privacy notice and terms are published (active,
current version not a draft), whether a community administrator (role admin,
legacy `is_admin` or tenant super admin; not a stand-in, a global super admin
or a platform team account) has ever signed in, and whether its mail goes out
from its own account (`own` only when `Mailer::loadTenantConfig()` would
really use it: `gmail_api` or `smtp` with the settings it needs filled in).
🔴 Yes/no only: no name, address of a person or email setting value is
selected; the email settings are tested for "not empty" inside the database.
A step that cannot be read is null and named in `unavailable`, never "not done".

Usage per community (`GET /v2/platform-team/usage?month=YYYY-MM`;
`UsagePerCommunityService`, 16 November 2026) is read-only: for one month,
each community's emails from `email_log` (sent = `sent` + `delivered`, failed,
bounced; mail with no community is its own "Platform mail" row), AI chat from
`ai_usage` (requests, tokens, recorded cost in US dollars), and the bytes its
groups' files take today (`group_files` + `group_media`, as the group storage
quota counts them; a current total, not a monthly one). A malformed or future
month is refused with 422. Map look-ups, automatic translation and other
stored files are not recorded anywhere and are listed as such, never as zero.
🔴 Counts and sums only: no address, subject, error text, file name or user id
is selected. A source that cannot be read is `false` in `sources` and its
figures are null.

Push notifications (`GET /v2/platform-team/push-notifications?days=1..30`,
default 14; `PushNotificationsService`, 16 November 2026) is read-only: from
`push_log`, per day (server time, UTC; every day listed, zeros included) the
count of each `status` (`delivered` shown as "accepted by the push service",
`partial`, `failed`, `no_targets` shown as "nobody to send to"), and per
community the first three over the window, rows with no community as their
own figure. Any other number of days is refused with 422. Some senders do not
write `push_log`, so the figures are a floor. 🔴 Counts only: `error` (free
text that may hold token fragments), `title`, `activity_type` and `user_id`
are never selected. A record that cannot be read answers `available: false`
with null figures.

Deployments (`GET /v2/platform-team/deployments`; `DeploymentHistoryService`,
16 November 2026) is read-only: the newest 30 good lines of the deploy record
(`deploys.jsonl`, written by `scripts/deploy/phases/record-deploy-metrics.sh`,
mounted read-only into the production app container only; path from
`platform_team.deploy_history_path`), newest first. Only the last 256 KB of the
file is read. 🔴 An allowlist per line (`timestamp, subcommand, status,
commit_short, subject, color, duration_s, commit_distance`): the server name,
the full commit and the previous commit never leave the server. A missing or
unreadable file answers `available: false` ("this server keeps no record"),
never an empty list; lines that are not JSON objects are counted in
`skipped_lines`.

Recent errors (`GET /v2/platform-team/errors`; `RecentErrorsService`, 16
November 2026) is read-only and switched off until `services.sentry.api_token`,
`services.sentry.org` and the PHP project id are all set, `api_base` is
`https://`, the organisation matches `[A-Za-z0-9_-]{1,64}` and every project id
is digits; otherwise it answers `{connected: false}` and makes no outside
request. Connected, per configured project (php always; react and webuk when
set) three GETs with a 5-second limit and no redirects: errors in 24 hours and
7 days (`events/`, `dataset=errors`) and unresolved issues seen in 14 days
(`issues/?limit=1`, total from `X-Hits`; with no such header the body is
decoded only to see whether it is an empty list, which is a real zero — no row
or title is read or kept). Cached 5
minutes; `?refresh=1` asks again, 6 a minute per caller. A failed project is
`available: false` with null figures and one `error` log line (project key,
status, exception class): 🔴 never the token, the address or a response body.

Rebuild search (`GET` and `POST /v2/platform-team/search-rebuild`;
`SearchRebuildController`, `PlatformTeam\SearchRebuildService`, 16 November
2026). The list covers every community (id, name, slug, switched on or off)
with the last rebuild started from the page, and whether the search service
answers now. `POST {tenant_id}` queues `ReindexTenantSearchJob` (queue
`search`, one try) for that community: 404 for a community that does not
exist, 409 while one is waiting or running for it, 503 (nothing queued) when
the search service does not answer; 6 a minute per caller; no second sign-in
step (it changes no member data). The job runs
`SearchReindexService::reindexTenant()`, the same loops
`scripts/sync_search_index.php` runs on every deployment, and keeps its state
in the cache (`search_rebuild:<id>`, 7 days). It adds and updates entries and
never empties the community's search first, so entries for deleted things
stay. A waiting or running record not refreshed for 30 minutes no longer
blocks a start and is shown as failed. Who started it is an `activity_log` row
with `tenant_id` NULL, the community as the entity.

Addresses and certificates (`GET /v2/platform-team/domains`, `POST
/v2/platform-team/domains/check`; `DomainCheckController`,
`PlatformTeam\DomainCheckService`, command `domains:check` daily at 05:20, 16
November 2026). For every community's own `tenants.domain` and
`tenants.accessible_domain`, and once each for the platform's own addresses
(`CommunitySetupChecklistService::platformAddresses()`): does the name resolve,
and when does the certificate a browser is given run out (verified as a browser
would; an untrusted certificate is a failure, never read unverified). Cached per
host (`domain_check:<host>`, 3 days); `ok`, `warning` (21 days or fewer),
`failing` (with a reason code), `unknown` (never checked). 🔴 The request names
a community (`{tenant_id}`) or `{platform: true}`, never a host. A host is
contacted only when it came from the tenants table or the platform's own list,
is a plain host name, and resolves only to public addresses
(`OutboundUrlGuard::publicAddressesForHost()`); the connection goes to one of
those addresses. No error message or address is kept or sent. A community on a
platform address is listed as using it and not checked on its own. Check now: 6
a minute per caller, 404 for an unknown community; who asked is an
`activity_log` row with `tenant_id` NULL.

Keys and connections (`GET /v2/platform-team/connections`; `ConnectionsService`,
16 November 2026) is read-only: for a fixed list of outside services, whether
the config key (or, where the code reads the environment directly, the same
environment value) that the service needs is set. 🔴 Each row is `key, group,
configured` and nothing else: never a value, a masked value or a length. It
replaces `GET /v2/admin/enterprise/config/secrets`, which sent the first and
last two characters of real keys to any global super admin (F-626); that
endpoint now answers the platform team only and sends `key, is_set, category`.

Translations (`GET /v2/platform-team/translation-coverage`;
`TranslationCoverageService`, 16 November 2026) is read-only: for each of the
ten languages other than English, over `lang/<locale>/*.json` and `*.php`
against `lang/en`, the number of phrases, how many are missing and how many are
still word-for-word English. Kept in the cache for an hour; `?refresh=1`
counts again. Unreadable English answers `available: false`, never zero. The
website half of the page is a build-time file (`/translation-coverage.json`,
`react-frontend/scripts/build-translation-coverage.mjs`), public like the
locale files it is counted from. Wording files only: no member or community
data is read.

Unfinished features (`GET /v2/platform-team/unfinished-features`;
`UnfinishedFeaturesService`, 16 November 2026) is read-only: every feature
marked alpha or beta in the admin Features page's registry
(`react-frontend/src/admin/modules/config/moduleRegistry.ts`, module-level
`stage` only), plus every feature whose `TenantFeatureConfig::FEATURE_DEFAULTS`
value is off, each with the communities that have it on
(`TenantFeatureConfig::mergeFeatures()` of the stored switches, every
community, active or not). The server keeps a copy of the stages
(`UnfinishedFeaturesService::STAGES`, because the API image does not ship
`react-frontend/`) and `UnfinishedFeaturesTest` fails when the copy and the
registry disagree in either direction. `caring_community` is listed with the
note `not_for_use` and nothing that links to it. 🔴 No switch and no link that
switches anything: a feature is changed in that community's own admin panel.
Community names and switches only; no member data is read.

Data requests (`GET /v2/platform-team/data-requests`;
`DataRequestsService`, 16 November 2026) is read-only: per community (every
community, including those with nothing open), the `gdpr_requests` that are
open (`pending` or `processing`) in total and by `request_type`, overdue (open
and `COALESCE(requested_at, created_at)` more than 30 days ago, the rule and
clock of `GdprService::complianceScore()`), nearly due (25 to 30 days, the
`gdpr:check-overdue-requests` warning), the age in days of the oldest open
one, and those completed in the last 90 days (`processed_at`, falling back to
`updated_at`). It does not call `GdprService`, which is bound to one community.
🔴 Counts only: no request id, member id, `verification_token`,
`export_file_path`, `metadata`, `notes` or `rejection_reason` is selected.
A figure that cannot be read is null and named in `unavailable`, never zero.
Requests are still answered in each community's own admin panel.

Legal documents (`GET /v2/platform-team/legal-documents`;
`LegalDocumentsService`, 16 November 2026) is read-only: per community (every
community), its `terms` and `privacy` documents (always listed, `exists: false`
when missing) and any other `legal_documents` row it has, each with whether it
is published (`LegalDocumentPublication::publishedSql()`: switched on and the
current version is not a draft; the Community setup page uses the same
helper), the published version's number and date, `requires_acceptance`, and,
only for a published document that requires acceptance, members asked and
members who have not accepted the current version. Members asked is the
population of `LegalDocumentService::eligibleMemberQuery()` (active,
not an administrator of any kind), as a grouped copy pinned by
`LegalDocumentsTest` to `getComplianceSummary()`. Plus `no_privacy_notice` per
community. 🔴 Counts only: no title, text, member id, IP address or user
agent is selected. A figure that cannot be read is null and named in
`unavailable`, never zero. Documents are still written and published in each
community's own admin panel.

Clean-up jobs (`GET /v2/platform-team/clean-up-jobs`; `CleanUpJobsService`,
16 November 2026) is read-only: a fixed list of the scheduled jobs that delete
data, each with how often it runs, the last success, the last failure and a
state (`ok`, `late` when the last success is older than twice its period,
`failing` when a failure is newer than the last success, `unknown` when nothing
is recorded). Scheduled commands are read from cache stamps
(`schedule:<command>:last_ok_at` / `:last_failed_at`, written for every
scheduled artisan command by `StampScheduledCommandOutcome`); the every-minute
runner's jobs from `cron_logs` (`job_id`, newest `success` and `error`);
`retention:enforce` also from `tenant_retention_runs`. 🔴 A job's output and
error text are never selected. A record that cannot be read gives
`readable: false`, never "no record". Two home page cards read alongside it:
`clean_up` (the worst state on the page) and `backup` (the verdict
`backup:verify` now writes to `backup:verify:status`; older than 26 hours is
`unknown`; the command runs four times a day, at 03:30, 09:30, 15:30 and
21:30, so one missed run does not blank the card). Neither carries anything
about a member or a community.

Agreements and renewals (`/platform-team/agreements`;
`PlatformAgreementService`, 16 November 2026): the platform team's own list
of the platform's agreements (`GET`/`POST /v2/platform-team/agreements`,
`PUT …/{id}`, `POST …/{id}/end`; there is no delete, so a mistake is ended).
🔴 `platform_agreements` is platform-global (no `tenant_id`); `community_id`
is a pointer with no foreign key, so removing a community never fails or
changes an agreement. 🔴 Each row may hold the name and email address of a
contact outside the platform, stored exactly as typed and sent to this page
only; each write's `activity_log` row has `tenant_id` NULL and names the
agreement by number only, never the contact. Nothing is filled in that was
not typed. The home page card `agreements` is `warning` when an agreement that
has not ended renews within 60 days or its renewal date has passed; there is
no reminder email.

Assurance facts (`/platform-team/assurance`, `GET /v2/platform-team/assurance`;
`AssuranceFactsService`) is read-only and internal: seven facts the platform can
measure about itself (the live version, two-step sign-in on senior accounts, the
access review, the daily backup check, open and overdue data requests, since
when failed sign-ins are counted, and the date of the last independent security
test). Each is read through the service that owns it, inside its own guard: one
that cannot be read is `available: false` and the others still answer. It sends
counts, dates and states only: no member, email, community or account id, no
customer's name, no export. 🔴 The test date comes only from
`platform_team.last_independent_test_on` (env
`PLATFORM_TEAM_LAST_INDEPENDENT_TEST_ON`, `YYYY-MM-DD`), which the platform's
owner sets on the server; unset, malformed or in the future, the page says "Not
recorded on this server". The code holds no date. Open security findings are
not on the server and are not shown.

**Left open on purpose.** An endpoint that a screen outside the panel still
calls keeps its previous check, and a test pins that a community admin still
gets an answer:

| Endpoint | Still used by |
|---|---|
| `GET` / `POST /v2/admin/tools/seo-audit` | the SEO overview (`/admin/seo`) |
| `GET /v2/admin/pages` | Pages |
| invite codes, the sign-up pause status | Community settings → Joining |
| `GET /v2/admin/matching/stats` | Smart matching |
| `GET /v2/admin/super/audit`, `GET /v2/admin/super/tenants` | the super admin audit log and community pages (tier A, confined to the caller's branch) |
| everything under `/v2/admin/national/kiss/` | the national dashboard's endpoints are not changed (they also admit holders of `national.kiss_dashboard.view`); only the screen moved |

The federation whitelist (read, add, remove) and partnerships (list, suspend,
reactivate, terminate) under `/v2/admin/super/federation/` were on this list
until 17 November 2026, because the per-community federation switches page
called them. Owner decision that day: they are platform team only, like the
rest of the federation dashboard. That page, which stays in the super admin
panel, now reads only its own scoped request
(`GET /v2/admin/super/federation/tenant/{id}/features`, confined to the
caller's branch) and shows the community's whitelist status and partnerships
read-only; a platform team member sees a link to the panel pages that change
them.

**Not in the panel.** Community billing (`/admin/billing*`), the Impact report
and the SEO overview stay in the admin panel (owner, 15 November 2026). Controls
*inside* pages that stay (the footer badge switch, the global super admin switch
on a user, permanent purge) keep their own checks and are only relabelled.

**The automatic billing checks (20 November 2026).** Only the platform team can
read or change the settings of the daily check (`GET`/`PUT
/v2/admin/super/billing/settings`), see what it would do today
(`GET /v2/admin/super/billing/standing/preview`) or set the paid-until date of
any community (`POST /v2/admin/super/billing/standing/paid-until`). Only the
platform team can record a payment that arrived outside Stripe
(`POST /v2/admin/super/billing/standing/record-payment`), read a community's
payments recorded by hand (`GET /v2/admin/super/billing/standing/payments`) or
say who a community pays (`POST /v2/admin/super/billing/standing/payer`). Each
starts with `requireGodPlatformAdmin()` and is pinned in
`AdminSuperControllerPlatformTeamLockTest`. A parent's manager has none of
these three; it sets a paid-until date for the communities below it on Branch
payments, and loses that for a child the platform team sets to pay the
platform. The check itself runs as the system
and is off until the platform team turns it on. A community's own admin may read
its own overdue days and member-limit state
(`GET /v2/admin/billing/standing`) and nothing about any other community.

**Pausing a community for non-payment (20 November 2026).** "Paused" is its own
state, recorded in `tenant_billing_standing`; it is not `tenants.is_active`. A
paused community's member side is closed for everyone, its own admins included,
and its admins keep the admin panel so they can find out why. Only the platform
team can pause, restore or exempt a community, from the Billing control page:
`POST /v2/admin/super/billing/standing/{suspend,restore,exempt}`, each starting
with `requireGodPlatformAdmin()` and pinned in
`AdminSuperControllerPlatformTeamLockTest`. A pause on a community also closes
every community below it; an exemption keeps a community, and everything below
it, open. A community's admin may read its own standing
(`GET /v2/admin/billing/standing`, `requireAdmin()`) and nothing else.

🔴 **A community's own billing page is its own admins' (22 November 2026,
F-640).** A tenant super admin may enter a community below its own for every
`/api/v2/admin/*` request, but not for that community's card billing: every
`/v2/admin/billing/*` endpoint except `standing` refuses a visiting manager
(403 `VISITING_MANAGER_NO_BILLING`, `AdminBillingController::refuseVisitingManager()`,
decided by `CrossTenantEntry::isVisitingNow()`) before anything is read or sent
to Stripe. Without it a parent's manager could change the plan on a lower
community's card subscription, start a checkout, open its Stripe portal and
read its invoices, which is exactly what Branch payments refuses
(`PAYS_PLATFORM`, `HAS_CARD_SUBSCRIPTION`). `standing` stays readable and
carries `visiting`, which the admin panel uses to hide the Billing link. A
platform-wide account is never a visitor and is unchanged. A new endpoint under
`/v2/admin/billing/` must start with the same refusal; pinned by
`VisitingManagerBillingTest`.

**A parent community's manager and the communities below it (20 November
2026).** The super admin panel's Branch payments page
(`/super-admin/branch-payments`) lets a tenant super admin, or a global super
admin, record the date a community is paid up to and pause or restore it:
`GET /v2/admin/super/branch-payments` and
`POST /v2/admin/super/branch-payments/{id}/{paid-until,suspend,restore}`. These
are in the panel's regional tier and are **not** platform-team-only. Each one
confines itself through `App\Support\Billing\BranchPayments`, the single rule
the list and every write share:

- the community must be below the caller's own
  (`SuperPanelAccess::canManageTenant()`): never its own, above or beside.
  Out of reach and "does not exist" answer the same 403;
- it must pay its parent. A community directly under the platform's own
  community pays the platform and is the platform team's: a manager of the
  platform community reaches it by the reach rule and is still refused (422);
- it must not be exempt. The exemption is the platform team's (422).

A community paused only because a community above it is paused cannot be
restored from below (422): it is restored on the community above. A community's
admins are mailed when it is paused or restored (`BillingStandingNotifier`).
Both ends are pinned in `tests/Laravel/Feature/Billing/BranchPaymentsEndpointsTest.php`.
The super admin panel stays open for a community that is itself paused, so a
paused parent's manager can still manage the communities below it; the broker
panel does not.

**Recording a payment and reading the history (22 November 2026).** Under the
same rule, a hub's manager records a payment a community below made to its
parent, with its amount, currency, method and reference
(`POST /v2/admin/super/branch-payments/{id}/record-payment`), and reads that
community's payments (`GET /v2/admin/super/branch-payments/{id}/payments`).
Each payment is stored with who was paid (`billing_payments.payee_tenant_id`:
null = the platform, otherwise the community's direct parent). A manager is
shown only the payments made to that parent, never one made to the platform or
to a parent the community had before, and a platform team member who recorded
one is not named to it. Reach is checked at both ends
(`BranchPayments::payeeFor()`): the paying community must be one the caller may
act on, and the community being paid must be the caller's own or one below it.
Pinned in `tests/Laravel/Feature/Billing/BranchPaymentsRecordPaymentTest.php`.
A manager can also void such a payment
(`POST /v2/admin/super/branch-payments/{id}/void-payment`): only one made to
that parent, so a payment the community made to the platform answers "not
found" exactly as one that does not exist. The platform team voids any payment
recorded by hand (`POST /v2/admin/super/billing/standing/void-payment`,
platform team only). Nothing is ever deleted. Pinned in
`tests/Laravel/Feature/Billing/BillingPaymentVoidTest.php`.

**Putting a child on a plan (21 November 2026).** On the same page, and under
exactly the same rule (`BranchPayments::refusalFor()`: below the caller, pays
its parent, not exempt), a hub's manager can put a community on a plan:
`GET /v2/admin/super/branch-payments/{id}/plans` lists the plans its parent
offers, on the parent's terms (`PlanTerms::availableTo()`), and
`POST /v2/admin/super/branch-payments/{id}/plan` `{plan_id}` puts it on one.
Any other plan, including one the parent has stopped offering and any
non-standard plan, is refused (422 `PLAN_NOT_OFFERED`). A community that still
holds a live card subscription with the platform is refused too (422
`HAS_CARD_SUBSCRIPTION`, `BranchPayments::planChangeRefusalFor()`): the change
would not reach Stripe, so only the platform team changes that plan. The write changes the
plan and nothing else (`TenantBillingService::changePlanOnly()`): the
assignment's custom price, discount, non-profit flag, notes and expiry are the
platform team's and are left as they were. It is audited as `plan_changed`
with source `hub`, and every admin of the community is mailed
(`BillingStandingNotifier::planChanged()`). The list carries each community's
plan and active members against its member number. Both ends are pinned in
`tests/Laravel/Feature/Billing/BranchPaymentsPlanEndpointsTest.php`. The
platform team keeps its own power to assign any community any plan. A
community that pays its parent can no longer check out by card
(`POST /v2/admin/billing/checkout` answers 422 `PAYS_PARENT`): it pays its
hub, and could otherwise put itself on a plan its hub has hidden.

**A hub's own version of the plans (21 November 2026).** The super admin
panel's Branch plans page (`/super-admin/branch-plans`) lets a hub change, for
the communities that pay it, the name, description, member number and prices
of each default plan, or stop offering a plan:
`GET /v2/admin/super/branch-plans?hub_id=`,
`PUT /v2/admin/super/branch-plans/{hubId}/plans/{planId}` and
`DELETE /v2/admin/super/branch-plans/{hubId}/plans/{planId}` (back to the
default). These are in the panel's regional tier and are **not**
platform-team-only. Each one confines itself through
`App\Support\Billing\BranchPlans::refusalForHub()`, which the list of hubs
shares:

- a tenant super admin may change **its own community's** version and that of
  any community below it, never one above or beside. Its own community is
  allowed here, unlike Branch payments, because these terms are about the
  communities below it: they change nothing about the hub's own plan, limit or
  standing;
- a global super admin, and the platform team, may change any community's;
- **the platform's own community (tenant 1) has no version, for anyone.** The
  communities directly under it pay the platform and are always on the default
  plans;
- out of reach, tenant 1 and "does not exist" answer the same 404
  `NOT_IN_REACH`. A community admin, broker or member gets 403.

A hub's version applies only to a community that pays that hub directly
(`App\Support\Billing\PlanTerms`): never to a grandchild, never to a community
that pays the platform. A plan a paying community is on cannot be hidden
(422 `PLAN_IN_USE`). Every change is in the hub's billing audit log
(`hub_plan_terms_changed`). Pinned in
`tests/Laravel/Feature/Billing/BranchPlansEndpointsTest.php`.

**The "how to pay" note (23 November 2026).** Whoever is paid writes one
plain-text note (600 characters at most) saying how to pay them, and every
community that pays them by hand is shown it: on its own Billing page, on its
admin warning line and in its payment emails
(`App\Support\Billing\HowToPay`, table `billing_how_to_pay_notes`, keyed by the
payee's community id; `1` is the platform itself).

- The platform's note is the platform team's alone:
  `GET`/`PUT /v2/admin/super/billing/how-to-pay`, each starting with
  `requireGodPlatformAdmin()` and pinned in
  `AdminSuperControllerPlatformTeamLockTest`.
- A parent community's note is written with
  `PUT /v2/admin/super/branch-plans/{hubId}/how-to-pay`, under the same reach
  rule as the plans above (`BranchPlans::refusalForHub()`): its own community
  or one below, never above or beside, never tenant 1.
- A community is told only the note of the payee it pays: its direct parent's
  when it pays its parent, the platform's when it pays the platform by invoice,
  none when it pays by card or is not billed. It is never handed the note of a
  community further up. A manager visiting from above is not sent it, and a
  community paused from above is told nobody's name and nobody's note.
- The note is another community's text. It is stored as written, never
  rendered as markup, and escaped before it goes into an email. Every change is
  in the payee's billing audit log (`how_to_pay_note_set`).

**A community's own payments (23 November 2026).** A community's own admins may
read the payments recorded for it (`GET /v2/admin/billing/payments`): the date,
the method, the amount, the date it is then paid up to, and whether it was paid
to the platform or to its parent. They are not sent who recorded or voided a
payment, the recorder's reference, or the reason for a void. A manager visiting
from a community above is refused, as on the rest of that community's own
billing (F-640); it reads the payments made to it on Branch payments. Both are
pinned in `tests/Laravel/Feature/Billing/HowToPayNoteTest.php`.

**The rule for going over the member number (21 November 2026).** Each
community has a rule for what happens when it goes over its plan's member
number (warn only, stop new members joining, pause, move up to the next plan)
and a number of days over before it acts. It resolves through
`App\Support\Billing\OverLimitRule`, the action and the days separately: the
community's own, then (when it pays a parent above tenant 1) the default its
parent set for its children, then the platform's (`BillingSettings`, default
pause after 30 days). Who may set it:

| Level | Endpoint | Who |
|---|---|---|
| The platform default | `PUT /v2/admin/super/billing/settings` (`over_limit_action`, `over_limit_grace_days`) | The platform team only |
| A hub's default for the communities that pay it | `PUT /v2/admin/super/branch-plans/{hubId}/over-limit` | A tenant super admin for **its own community** and any community below it, through `BranchPlans::refusalForHub()` exactly as Branch plans; a global super admin and the platform team for any; never tenant 1 (404 `NOT_IN_REACH`) |
| One community's own rule | `POST /v2/admin/super/branch-payments/{id}/over-limit` | A tenant super admin for a community **below** it that pays its parent and is not exempt, through `BranchPayments::refusalFor()` exactly as the other Branch payments writes (403 out of reach, 422 `PAYS_PLATFORM` / `EXEMPT`) |
| One community's own rule | `POST /v2/admin/super/billing/standing/over-limit` | The platform team only (`requireGodPlatformAdmin()`), any community but tenant 1 |

"Move up" cannot be chosen for a community that pays the platform by card or
holds a live card subscription (422 `RULE_NOT_ALLOWED`,
`OverLimitRule::refusalFor()`; the lists carry `upgrade_allowed` from the same
rule); a default of "move up" reaching such a community is treated as warn
only. Every change is audited (`standing_over_limit_rule_set`,
`standing_children_over_limit_rule_set`) and restarts the days-over count of
the communities it reaches, so no setting causes a pause the next morning.
Nothing acts while the platform team's "Automatic checks" switch is off.
Pinned in `tests/Laravel/Feature/Billing/OverLimitRuleEndpointsTest.php`,
`BranchPaymentsEndpointsTest.php` and the platform team lock test.

**What "stop new members joining" closes.** `App\Support\Billing\JoiningGate`
shuts a community's door while it, or a community above it, has the
`block_joining` rule, a watched plan limit, and active members at or over the
limit (with the automatic checks on; never tenant 1). The walk upward stops at
the first exempt community, itself included: an exempt community shields
itself and everything below it, as for the pause.
A door is shut only after the daily check has told that community's admins,
under the terms in force now, that it is at or over its number (its recorded
terms key matches, and a `reached` or `over` notice was sent and accepted), so
a change of terms or switching the checks on shuts nothing until the next run.
A door shut because of a community ABOVE it also needs that lower community's
own admins to have been told (`joining_closed_notice_key` records the upper
community and the terms it was told under; written only when the mailer
accepted the email); until then the community above neither shuts its door nor
caps its imports. Its admins are told again when joining opens.
Shut doors answer 403 `COMMUNITY_NOT_TAKING_MEMBERS`: the sign-up form, sign-up
through Google and the like (shown as "closed to sign-ups"), single sign-on
creating an account, and every account an administrator creates
(`AdminCreatedAccountAdmission::decide()`: adding a member, super admin create,
assisted and paper sign-up, club import), letting a never-approved sign-up in
(approve, a status change to active, reactivate; bulk approve takes the room
left and lists the rest in `limit_refused_ids`), and a super admin moving
someone in (bulk move takes the room left too). The CSV member import adds only
the room left and reports the rest per row (`left_out_rows`). A door shut by a
community above is explained without quoting that community's number. Left
open on purpose, because the person already joined: reactivating or changing
the status of a member who was approved before, the email confirmation link,
password reset, identity-check results and an admin's approval of one. Pinned in
`tests/Laravel/Feature/Billing/JoiningClosedDoorsTest.php` and
`JoiningGateTest.php`.

**Adding a page to the panel.** Mount it in `PlatformTeamRoutes.tsx`, add it to
`PlatformTeamSidebar.tsx` in the zone that matches what the page acts on ("The
whole platform" or "This community"), start each of its endpoints with
`requireGodPlatformAdmin()`, and add the endpoint to its controller's lock test.
Before locking an endpoint, grep `react-frontend/src`, `mobile/` and `web-uk/`
for other callers: one that stays outside the panel makes the endpoint a
left-open exception, recorded in the table above.

---

## The broker application

Brokers have a dedicated interface at `react-frontend/src/broker/`, separate from
the admin panel. It covers: Dashboard, Members, Onboarding, Exchanges, Match
Approvals, Messages / Message Review, Content / Comment / Feed / Review
moderation, Risk Tags, Safeguarding, Vetting, Insurance Certificates, User
Monitoring, Reports and Archive.

Exchange sign-off is part of the exchange state machine rather than bolted on:
`exchange_requests` carries a `pending_broker` status alongside
`broker_approved_at`, `broker_notes` and `broker_conditions`.

---

## Two authorisation systems coexist

**1. Role string plus boolean flags on `users`** — the live system for
tenant/platform tiers. `users.role` plus `is_admin`, `is_super_admin`,
`is_tenant_super_admin`, `is_god`, `is_approved`. `AdminTier` is the canonical
predicate; prefer it over reading columns directly.

**2. A permission/RBAC schema** — `roles`, `permissions`, `role_permissions`,
`user_roles`, `user_permissions`. `user_roles.scope_organization_id` supports
per-organisation scoped roles. This system is used narrowly today, for a specific
set of permissions rather than as a general replacement for tier 1.

Permission slugs that are genuinely enforced in code today:

| Slug | Enforced in |
|---|---|
| `safeguarding.manage`, `safeguarding.view` | `CaringCommunity\SafeguardingService`, `AdminSafeguardingController` (for accounts that are neither admin tier nor broker/coordinator — those pass by role). No screen can grant either today. |
| `volunteering.hours.review` | `VolunteerService` |
| `national.kiss_dashboard.view` | `Admin/NationalKissDashboardController` |
| `verein.members.import` | `EnsureIsAdmin` (the one permission-based bypass of the admin gate), `AdminCaringCommunityController` |
| `verein.dues.manage`, `verein.members.manage` | `Verein/VereinDuesAdminController` |

Role presets for hierarchical deployments are installed by
`app/Services/CaringCommunityRolePresetService.php` (`national_admin`,
`canton_admin`, `municipality_admin`, `cooperative_coordinator`,
`organisation_coordinator`, `trusted_reviewer`).

---

## Known caveats

These are real and worth knowing before you write an authorisation check.

- **Some role strings are never written.** The admin API only ever assigns
  `member`, `admin` or `broker` to `users.role`. `super_admin`, `god`,
  `tenant_admin` and `coordinator` are checked in code but are expressed through
  boolean flags (or not granted at all). **A gate that tests only the role string
  will under-authorise a real platform administrator.** Always go through
  `AdminTier`, or check the flags alongside the string.
- **Most declared RBAC permission slugs are not enforced.** The permission
  catalogue offered in the role editor is much larger than the enforced set listed
  above. A slug being grantable does not mean anything checks it — verify before
  relying on one. `members.assisted_onboarding` is a notable example: it is granted
  by four role presets and checked nowhere.
- **`is_admin` is legacy.** The column is still honoured by `AdminTier`, but it is
  marked deprecated in the schema and has no granting endpoint. Prefer roles.
- **Acting on behalf of another member is a separate subject** with its own
  mechanisms and its own gaps — see [SAFEGUARDING-AND-CONSENT.md](SAFEGUARDING-AND-CONSENT.md).
- **Moving a user between tenants does not move their data.** `User::moveTenant()`
  changes `users.tenant_id`, revokes sessions and deletes passkeys (which are
  RP-ID-scoped, so they cannot survive the move) — and touches nothing else. Every
  other tenant-scoped table keeps the old `tenant_id`. Because `users.balance` is a
  column on `users`, the member arrives in the destination tenant with their
  balance intact but no transaction history behind it, while the origin tenant
  retains that history. There is no repair tooling. The API response fields
  `records_moved` and `tables_failed` describe the single-row update and a passkey
  precondition respectively — they do not report a multi-table migration, because
  none happens. Treat the feature as "reassign an account", not "transfer a
  member".

---

## Adding an authorisation check

1. Use the existing middleware where you can: `admin`, `broker-or-admin`, or the
   super-admin group. Route-level gating is the norm in `routes/api.php`.
2. In a controller, use the `BaseApiController` helpers (`requireAdmin()`,
   `requireBrokerOrAdmin()`) rather than reading `users.role` yourself.
3. If the action can create a conflict of interest, add a self-dealing guard and a
   test for it.
4. If you add a genuinely new capability, prefer extending the tier model over
   adding an unenforced permission slug.
