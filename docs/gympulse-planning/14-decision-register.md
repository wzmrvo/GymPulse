# GYMPULSE — Decision Register & Consolidated Assumptions

*Status rule: An AI recommendation is NOT an approval. Items stay `RECOMMENDED`, `PROPOSED`, or `UNRESOLVED` until the product owner explicitly approves them.*

## 1. Decision Register (Ordered by Priority Tier)

### Tier 1 — Blocks Schema, Security & M1 Foundation

| ID | Topic | Status | Why It Matters | Options | Recommendation | Technical & Business Consequences |
|---|---|---|---|---|---|---|
| `D-003` | Tenant isolation & RLS design | `APPROVED (2026-12-21)` | Core security boundary preventing cross-tenant leaks | (a) Shared PG + `org_id` + `FORCE RLS` + composite FKs; (b) Schema-per-tenant; (c) DB-per-tenant | **(a)** (`ASM-02`) | Lowest cost & simplest migrations; demands strict `SET LOCAL` + `T-SEC-*` testing |
| `D-006` | Launch role set & full RBAC matrix | `APPROVED (2026-12-21)` | Controls access across all endpoints & UI | (a) 4 roles (`owner`, `branch_manager`, `staff`, `super_admin`); (b) Add `org_admin`/`support` now | **(a)** (`ASM-03`) + approve `06` matrix | Keeps MVP simple; avoids premature multi-admin complexity |
| `D-004` | Organization relationship types | `APPROVED (2026-12-21)` (deferred types) | Shapes tenancy & future franchise sharing | (a) Outline table w/ candidate enum now; (b) Lock final legal taxonomy now | **(a)** defer final types post-MVP | Zero M1 rewrite; allows real franchise discovery before locking types |
| `D-001` | Backend language & runtime | `APPROVED (2026-12-21)` | Governs hosting, jobs, portability, velocity | (a) TS + Hono (Workers + Docker); (b) Node/NestJS; (c) Python/FastAPI; (d) Go/Chi | **(a)** (`ASM-01`) | Single language w/ PWA & free Workers fit; watch 10 ms CPU cap for hashing/PDF |
| `D-002` | Free-first hosting stack | `APPROVED (2026-12-21)` | Sets S0/S1 infra & lock-in risk | (a) CF Pages + Workers + Neon SG + GitHub; (b) Supabase bundle; (c) Local-only | **(a)** (`ASM-09`) | Commercial-safe free tiers & SG DB region; must handle 5-min Neon wake & off-provider backup |
| `D-042` | Cloudflare R2 credit-card gate vs S0 local storage | `APPROVED (2026-12-21)` | R2 requires a card on file w/ no hard cutoff (`A3`) | (a) Local MinIO in S0, defer R2 card until S1; (b) Add card for R2 now | **(a)** (`ASM-09`) | Preserves strict zero-card S0; 1-env-var swap to R2/S3 later |
| `D-034` | MVP scope & phasing (`M1`–`M4`) | `APPROVED (2026-12-21)` (M1 approved to build) | Prevents scope creep delaying pilot | (a) M1–M4 scope (`01`, `13`); (b) Build all 9 phases before pilot | **(a)** (`ASM-05`) | Fastest path to real gym feedback; post-MVP hooks preserved |

### Tier 2 — Blocks M2 / M3 Build

| ID | Topic | Status | Why It Matters | Options | Recommendation | Technical & Business Consequences |
|---|---|---|---|---|---|---|
| `D-036` | Offline attendance approach | `IMPLEMENTED (placeholder)` | Balances front-desk uptime vs data-at-rest risk | (a) Option A provisional queue; (b) Option B encrypted local roster | **(a)** (`ASM-04`, `ASM-13`) | Safer on lost phones & simpler; offline scans wait for sync to be trusted |
| `D-039` | Offline clock drift & max age thresholds | `CONFIGURABLE PLACEHOLDER` | Controls anti-abuse review queue | Configurable per-org placeholders (e.g., 15m drift / 24h age) | Placeholder defaults (`ASM-10`) | Too tight = noisy review queue; too loose = easier back-dating |
| `D-038` | Stale / unfinished attendance session rule | `CONFIGURABLE PLACEHOLDER` | Prevents locking members out next day | (a) Auto-flag `unfinished` after 12h/midnight; (b) Hard block check-in | **(a)** (`ASM-11`) | Smooth front desk + preserves audit visibility of missed check-outs |
| `D-040` | Active QR token count & rotation policy | `IMPLEMENTED (1 active)` | Balances card convenience vs revocation security | (a) 1 active token/member; (b) Multiple devices/cards | **(a)** (`ASM-12`) | Cleaner revocation on lost card; staff can reissue anytime |
| `D-021` | Membership freeze/hold defaults & proration | `IMPLEMENTED (placeholder)` | Prevents inconsistent staff handling | Configurable org placeholders (`R22`) | Use `R22` + `ASM-06`; defer proration | Ready for M2; owner can tune numeric values per gym |
| `D-041` | Payment receipt numbering & disclaimer | `IMPLEMENTED (disclaimer)` | Legal BIR compliance risk (`T1`) | Label "Payment Record / Acknowledgement (Not an Official Receipt)" | Use disclaimer (`ASM-15`) | Protects gyms/platform from issuing non-compliant "Official Receipts" |
| `D-035` | First notification channel (SMS) follow-up | `APPROVED` (channel) / `MOCK IN S0` | `A2` approved SMS; live sending costs money & needs PH Sender ID | (a) `MockSmsProvider` in S0/M3, select PH gateway/gym-credits pre-S1; (b) Buy credits now | **(a)** (`ASM-14`) | Respects `A3` zero spend; verifies once-only/opt-out/freeze logic cleanly |

### Tier 3 — Blocks S1 Pilot

| ID | Topic | Status | Why It Matters | Options | Recommendation | Technical & Business Consequences |
|---|---|---|---|---|---|---|
| `D-025` | Data retention periods by category | `UNRESOLVED` | Governs privacy, disk growth, & deletion | Set after PH legal/tax review (`P7`) | Defer numeric limits until counsel review | Protects against deleting legally required tax/audit records |
| `D-028` | Backup frequency, retention & RPO/RTO | `RECOMMENDED` | Limits data loss on free-tier failure | Nightly encrypted off-provider dump, 30d placeholder, RPO 24h / RTO 1d | Approve `ASM-07` targets | Low/zero cost at pilot; verified monthly restore required |
| `D-029` | Production hosting budget | `UNRESOLVED` | Gates S2 migration off free tiers | Owner defines monthly budget ceiling | Set before first paying customer | Prevents surprise hosting bills |
| `D-030` | Exit triggers & % alert thresholds (S1→S2) | `RECOMMENDED` | Prevents front-desk outages | Trigger list in `10` §3 | Approve triggers + set % caps | Clear objective move-to-paid criteria |
| `D-037` | PH compliance review (`P1`–`B3`) | `UNRESOLVED` | RA 10173 / BIR / NTC obligations | Engage PH privacy & tax pro | Complete `P1, P2, P5, T1` pre-S1 | Mandatory gate before storing real member/financial data |

### Tier 4 — Post-MVP (Defer Until Pilot Learning)

| ID | Topic | Status | Options / Note |
|---|---|---|---|
| `D-005` | Member sharing & cross-org branch transfer rules | `UNRESOLVED` | Keep separate org namespaces; explicit transfer workflow later |
| `D-007` | Parent reporting fields & consent controls | `UNRESOLVED` | Define exact `data_sharing_grants` categories with franchise prospects |
| `D-008` | Final subscription plan names | `PROPOSED` | `Local`, `Growth`, `Network`, `Global` |
| `D-009` | Monthly / annual PHP prices | `UNRESOLVED` | Defer until market research; do NOT invent prices |
| `D-010`–`D-014` | Branch allowances, extra branch pricing, storage GB, overage, staff/resource limits | `UNRESOLVED` | Set alongside `D-009` |
| `D-015` | Trial tier & post-trial behavior | `PROPOSED` | 30-day higher-tier trial; no auto-charge; preserve data |
| `D-016` | Payment gateway provider (PH) | `UNRESOLVED` | Neutral comparison in `03` (PayMongo vs Xendit); MVP is manual |
| `D-017` | Analytics entitlements per tier | `UNRESOLVED` | Never paywall core operations/retrieval (`R32`) |
| `D-018`–`D-020` | GymRank formula, thresholds/tie-breakers, verification & opt-in policy | `UNRESOLVED` | 3 neutral scoring options in `12` §5; no formula finalized |
| `D-022` | Refund & accounting/tax scope | `UNRESOLVED` | Partial/full refunds + append-only ledger in MVP; tax rules open (`T3`) |
| `D-023` | Branch transfer / sale workflow | `UNRESOLVED` | Define custody of historical records & members before franchise sales |
| `D-024` | Shared staff across independent orgs | `UNRESOLVED` | Schema already allows multiple `organization_memberships` rows per `user_id` |
| `D-026` | Permanent deletion approval thresholds | `UNRESOLVED` | 7-stage workflow outlined in `12` §3 |
| `D-027` | Legal hold process | `UNRESOLVED` | `legal_holds` outline table included |
| `D-031` | Future production region | `PROPOSED` | AWS Singapore (`ap-southeast-1`) — validate latency & price |
| `D-032` | Enterprise dedicated infrastructure policy | `UNRESOLVED` | Defer until contractual demand warrants |
| `D-033` | Brand name **GYMPULSE** trademark/domain | `APPROVED` (name) / `UNVERIFIED` (clearance) | Run Philippine IPOPHL trademark, DTI/SEC & domain checks (`B1`) |

## 2. Consolidated Assumptions Register (Every `ASSUMPTION` Listed Exactly Once)

| ID | Ref | Assumption Summary | Alternative & Consequence |
|---|---|---|---|
| `ASM-01` | `RC1` / `D-001` | TypeScript modular monolith using Hono (Web-Standard Fetch API) w/ Workers + Node/Bun Docker adapters | NestJS or FastAPI — loses free Workers compatibility & requires container host earlier |
| `ASM-02` | `RC2` / `D-003` | Shared PostgreSQL + `organization_id` + `FORCE RLS` (`SET LOCAL`) + composite FKs + backend RBAC | Schema-per-tenant — stronger physical split but harder migrations & connection pooling |
| `ASM-03` | `RC3` / `D-006` | Four launch roles (`owner`, `branch_manager`, `staff`, `super_admin`); defer `parent_brand_admin` & separate `support` | Adding `org_admin`/`support` at launch — adds permission matrix complexity before pilot need |
| `ASM-04` | `RC4` / `D-036` | Offline attendance Option A: provisional local PWA queue validated on sync | Option B encrypted cached roster — offline pass/fail but adds phone PII-at-rest risk & sync lag |
| `ASM-05` | `RC5` / `D-034` | MVP scope strictly M1–M4; post-MVP modules get outline schema/interface hooks only | Full 9-phase build pre-pilot — delays learning & risks building unused features |
| `ASM-06` | `RC6` / `D-021` | Configurable per-org freeze placeholders (monthly+, 7–30d, ₱0, max 2/term, close active check-in first, Owner-only back-date) | Fixed global policy — inflexible for gyms; deferring freeze forces manual ad-hoc edits |
| `ASM-07` | `RC7` / `D-028` | Nightly encrypted off-provider `pg_dump` + object mirror, 30d placeholder, pilot RPO 24h / RTO 1 working day, monthly restore test | Relying on Neon PITR alone — violates single-provider resilience (6h window on Free) |
| `ASM-08` | `RC8` | Modular monolith with 11 bounded modules (`R36`) + Docker Compose for local/S2 parity | Microservices — massive premature operational overhead for MVP |
| `ASM-09` | `RC9` / `D-002` / `D-042` | S0 stack: CF Pages + Workers + Neon SG Free + GitHub + **local MinIO** (R2 deferred until owner approves card-on-file); S2 target AWS SG | Supabase Free — risks 7-day auto-pause, 500 MB DB cap & zero automated backups |
| `ASM-10` | `R18` / `D-039` | Offline safety placeholders (configurable): clock drift > 15 min OR age > 24h → `needs_review` | No thresholds — allows silent back-dating/stale abuse |
| `ASM-11` | `R16` / `D-038` | Stale `checked_in` session > 12h (or past branch midnight) flagged `unfinished`; staff closes/flags w/ reason on next visit | Hard-blocking check-in forever — frustrates front desk & causes staff workarounds |
| `ASM-12` | `R15` / `D-040` | Default 1 active QR token per member (256-bit CSPRNG, SHA-256 hashed); regenerate revokes old immediately | Multiple active tokens — harder lost-card containment |
| `ASM-13` | `R18`+`R20` | Offline queue in MVP covers attendance check-in/out ONLY; walk-in payment confirmation requires online connectivity | Offline cash queueing — creates unverified ledger reconciliation conflicts |
| `ASM-14` | `R27`+`A3` / `D-035` | Use `MockSmsProvider` in S0/M3 dev at ₱0; enable real PH SMS gateway in S1 only after budget/provider approval | Buying SMS credits immediately — violates `A3` zero-spend guardrail |
| `ASM-15` | `R24`–`R25` / `D-041` | Append-only financial ledger, integer `*_centavos BIGINT`, full/partial refunds keeping original branch, label **"Payment Record / Acknowledgement (Not an Official Receipt)"** | Mutable rows / float math / "Official Receipt" label — audit & BIR compliance risk |
| `ASM-16` | `R10` / `D-004` | Internal branch addition inside auth'd org; external parent/franchise links use verified invite code/org ID, never open name search | Public org-name search — enables tenant enumeration & accidental attachment |
| `ASM-17` | `R11`+`R13` | Digital Gym ID PDF/PNG downloaded & shared by Owner/Staff directly; zero unauthenticated public profile/ID URLs in MVP | Public tokenized ID URL — adds anonymous enumeration/leakage surface before security review |
| `ASM-18` | `R21`+`R29` | Calendar-date membership validity & daily revenue/attendance cutoffs use `branches.timezone` (fallback `Asia/Manila`) | UTC cutoffs — shifts PH midnight/daily revenue by 8 hours |
