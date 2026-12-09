# Security Summary

**Reviewed Files**: 11  
**Issues Resolved**: 10

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Live Event Stream Spoofing | `server.ts` | 1900, 1973 | The live stream endpoint accepted anonymous connections and trusted a `?role=admin` query parameter, leaking admin notifications, driver coordinates, and SOS phone numbers. | Critical | Fixed | Required single-use server-minted stream tickets (`POST /api/auth/sse-ticket`), bound every stream client to its verified session role/ID, and restricted broadcasts per role. |
| Missing Deny-by-Default API Gate | `server.ts` | 1900, 5584 | Protected endpoints relied only on per-route checks, and unknown `/api/*` paths fell through to the frontend HTML handler instead of denying access. | High | Fixed | Added a centralized deny-by-default `/api` middleware requiring valid sessions and role prefixes (`/admin`, `/driver`, `/user`), plus a JSON `404` catch-all before static serving. |
| Unverified Google Sign-In Takeover | `server.ts` | 3000 | `POST /api/auth/google` issued a valid Rider session for the primary account without verifying any Google ID token and overwrote the primary profile. | Critical | Fixed | Required a server-configured `GOOGLE_CLIENT_ID` and verified Google ID token email/audience before creating or signing into a user account; gated UI button on server config. |
| Unregistered OTP Fallback & Takeover | `server.ts` | 2714 | Login OTP verification fell back to the primary Rider or Captain account on unrecognized phone numbers and overwrote their phone number; OTPs were not role-scoped. | Critical | Fixed | Scoped login OTP keys to `login:<role>:<phone>`, required registered accounts on login OTP requests and verification, and removed all primary-account fallbacks. |
| Cross-User & Cross-Driver Ride/Chat Access | `server.ts` | 3422, 3534 | Riders and Captains could cancel, rate, tip without wallet funds, or read/post in any ride's private chat without checking ride ownership. | High | Fixed | Enforced `isRideOwnedByUser` on Rider actions, `ride.driverId === driver.id` on Captain ride actions, and assigned-party membership on `/api/rides/:rideId/chat`. |
| Missing SOS Ownership Enforcement | `server.ts` | 3852, 3934 | Live SOS location updates and SOS resolution only checked ownership if `alert.userId` was truthy, allowing cross-user tampering if omitted. | High | Fixed | Switched SOS location and resolution checks to fail closed unless `alert.userId === session.subjectId` and `alert.triggeredBy === session.role`. |
| Captain KYC Gate & Ride State Bypass | `server.ts` | 4368, 4506 | Unapproved/offline Captains could accept rides, and Captains could complete rides repeatedly without verifying the Rider Start OTP to mint extra payouts. | High | Fixed | Required approved KYC, active daily pass, and online status on ride acceptance, required `IN_PROGRESS`/`ARRIVED` before completion, and blocked replay payouts (`409`). |
| Driver UI Start OTP Exposure | `src/components/DriverPortal.tsx` | 1122 | The Captain dashboard displayed the Rider's 4-digit Start OTP hint on screen while the backend redacted OTPs. | Medium | Fixed | Removed the Start OTP hint from `DriverPortal.tsx` and kept server-side redaction active on all driver ride payloads. |
| Unauthenticated Frontend Event Listeners | `src/App.tsx` | 32 | Browser dashboards opened unauthenticated `EventSource` connections on load even before signing in or after signing out. | Medium | Fixed | Added `openAuthenticatedStream` to mint short-lived stream tickets from Bearer tokens, revoke sessions on logout, and clear expired local sessions automatically. |
| CSV Formula Injection & External Link Scheme | `server.ts` | 5558 | Admin CSV exports quoted strings without neutralizing leading formula characters (`=`, `+`, `-`, `@`), and Police map links lacked `https://` scheme filtering. | Medium | Fixed | Prefixed formula-leading CSV cells with a single quote in `escapeCsvCell` and restricted external map links in `UserPortal.tsx` to `https://` URLs. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Session Signing & Revocation | `server.ts` | Session tokens carry an HMAC-SHA256 signature tied to `(role, subjectId)`, enforce a 12-hour TTL, and are invalidated immediately by `POST /api/auth/logout`. |
| Admin Authentication Protection | `server.ts` | Admin passcode claim and login enforce timing-safe comparison, scrypt password hashing, WhatsApp/Demo OTP verification, and failed-attempt rate limiting (`429`). |
| Secrets & Environment Handling | `.env.example` | WhatsApp tokens, webhook secrets, session signing keys, and Google OAuth Client IDs are read strictly from server environment variables (`process.env`). |
| Webhook Integrity Verification | `server.ts` | Inbound Meta WhatsApp webhooks verify `hub.verify_token` and optional/strict `X-Hub-Signature-256` HMAC signatures over the raw request payload. |
| Dependency Security | `package.json` | Audited 264 installed packages with zero known dependency vulnerabilities reported. |

---

## PoC Verification

### Unauthenticated Live Stream Role Spoofing
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Authentication & Client-Controlled Role Trust |
| Impact | Critical |
| Affected File | `server.ts:1900` |
| Test Scenario | Send `GET /api/stream?role=admin` without any authorization header or stream ticket. |

#### How It Was Fixed
The centralized `/api` guard rejects unauthenticated `/api/stream` connections unless a valid Bearer session or a single-use server-minted ticket (`POST /api/auth/sse-ticket`) is presented, and the stream handler derives role and subject strictly from the server ticket.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `GET /api/stream?role=admin` enters the global `/api` middleware | Request enters `server.ts:1900` |
| 2 | Middleware finds no Bearer session and no valid single-use `ticket` query parameter | Fails check at `server.ts:1917` |
| 3 | Server returns HTTP `401` and never registers the socket in `sseClients` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Anonymous callers cannot connect to the real-time stream or spoof `role=admin` to receive private alerts or PII.

---

### Unverified Google Sign-In Account Takeover
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Token Verification |
| Impact | Critical |
| Affected File | `server.ts:3000` |
| Test Scenario | Send `POST /api/auth/google` with `{"email":"attacker@evil.test","name":"Attacker"}` and no verified Google ID token. |

#### How It Was Fixed
`POST /api/auth/google` now requires `GOOGLE_CLIENT_ID` to be configured on the server and verifies the submitted `idToken` against Google's token verification endpoint before matching or creating an account, never reusing the seeded primary account for arbitrary emails.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request hits `POST /api/auth/google` at `server.ts:3000` | Handler validates configuration |
| 2 | Server checks `GOOGLE_CLIENT_ID` (returns `503` if unset) or verifies `idToken` signature, audience, and verified email (`401`) | Fails verification at `server.ts:3002-3048` |
| 3 | Request is rejected with no session token issued and no existing account modified | **Handled Safely** |

#### Conclusion
**Fix Verified** - Forged or unauthenticated requests to Google Sign-In can no longer hijack existing Rider accounts.

---

### Unregistered Phone Login OTP Bypass
#### Summary
| Field | Value |
|---|---|
| Issue Type | Fallback Identity Takeover |
| Impact | Critical |
| Affected File | `server.ts:2714` |
| Test Scenario | Attempt `POST /api/auth/request-otp` and `POST /api/auth/verify-otp` with unregistered phone `+91 90000 12345`, or replay a Captain OTP under the Rider role. |

#### How It Was Fixed
Login OTP keys are now scoped by both role and normalized 10-digit mobile number (`login:<role>:<phone>`). Unregistered phone numbers are rejected with `404`/`401`, and primary-account fallback and phone mutation logic were removed.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `POST /api/auth/request-otp` or `POST /api/auth/verify-otp` | Role and 10-digit phone normalized |
| 2 | Server looks up `login:${role}:${normalizedInput}` and checks exact account match in `usersList` or `driversList` | Fails at `server.ts:2561-2574` / `2745-2765` |
| 3 | HTTP `404` or `401` returned; seeded primary accounts remain untouched | **Handled Safely** |

#### Conclusion
**Fix Verified** - Attackers cannot use unregistered phones or cross-role OTPs to take over existing Rider or Captain accounts.

---

### Cross-User Ride, Chat, SOS, and Payout Replay Authorization
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Object-Level Ownership & State Enforcement |
| Impact | High |
| Affected File | `server.ts:3422`, `server.ts:3534`, `server.ts:3852`, `server.ts:4506` |
| Test Scenario | Authenticated Rider B attempts to cancel/rate/chat on Rider A's ride or resolve Rider A's SOS; Captain B attempts to start/complete Captain A's ride; Captain A replays trip completion before OTP start or after completion. |

#### How It Was Fixed
Every per-ride, per-chat, and per-SOS endpoint now verifies ownership against `session.subjectId` and `session.role` (returning `403` on mismatch), while ride lifecycle transitions enforce valid status progression (`409` on premature or duplicate completion/rating).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Authenticated non-owner sends request to `/api/user/rides/:id/cancel`, `/api/rides/:id/chat`, `/api/sos/:id/location`, or `/api/driver/rides/:id/complete` | Bearer session validated |
| 2 | Route checks `isRideOwnedByUser`, `ride.driverId === driver.id`, or `!alert.userId \|\| alert.userId !== session.subjectId` | Fails ownership check (`403`) or state check (`409`) |
| 3 | Mutation is aborted with no wallet, ride, or SOS changes | **Handled Safely** |

#### Conclusion
**Fix Verified** - Users and Captains can only inspect or modify their own rides, chats, and SOS alerts, and automated tests (`npm run test:security`) verify all deny-by-default controls end-to-end.
