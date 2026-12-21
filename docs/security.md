# Security model and limits

Use synthetic data on an isolated host. Seeded identities have individual initial passwords and six-digit PINs derived at setup using a random local root. The fixture loader writes salted Argon2id hashes. The C++ API verifies credentials and hashes replacements with libsodium. The login helper displays original values only in an interactive terminal. Keep the ignored environment file, database credentials, local TLS material and backups private. The local operator can reproduce initial credentials and delivery codes.

## Authentication

- Successful password checks produce a challenge. For unenrolled demo users the response includes a reference. The private console derives the code using DELIVERY_KEY. Redis stores a keyed proof for 180 seconds with four attempts per challenge and an additional user throttle. The code itself stays out of browser responses and logs. Five failed passwords trigger a 15-minute lock.
- All portals, including administration, require the second step. The local console shares a trust boundary with the simulator. Enrol an independent TOTP device for separation. Only enrolled users can authenticate when LOCAL_DEMO is disabled. Recovery requires the password and a single-use recovery code, revokes existing sessions, clears all codes and removes TOTP. Re-enrol before signing out when local demo delivery is unavailable.
- Rotation of password and PIN requires current credentials, revokes sessions and invalidates pending challenges. Enrolling TOTP revokes other sessions. The API checks each session's idle cutoff and eight-hour lifetime, issues five-minute signed access cookies and rotates refresh secrets. Only digests of refresh and scoped balance keys are stored.
- State-changing browser calls require an allowed Origin and X-Strata header. Secure, HttpOnly and SameSite Strict cookies are used on TLS. Local Vite uses HTTP with separate portal cookie prefixes. Network throttles use the peer address unless a trusted Caddy proxy supplies the configured PROXY_KEY and replaces the client address header. Vite development traffic shares loopback quotas.

## Data boundaries

The API binds SQL parameters, checks PINs, scopes reads and checks current roles and permissions on commands. A fresh login is required for high-value payment submission. Caddy sends framing, content and referrer restrictions. The API limits request size, sends no-store and seals supporting files before storage. Branch staff must open attached evidence before verifying an application. File type and size checks provide limited screening. There is no malware scanner or real identity verification.

Keep SIGN_KEY available for enrolled authenticator secrets and encrypted evidence. Plan migration and re-encryption before replacing that key. Keep DEMO_ROOT, DELIVERY_KEY and PROXY_KEY separate from published assets. Local setup generates these values. Do not reuse this development configuration on a public service.

The application role cannot update journals or audit history. Privileged host and database operators remain trusted. Independent security assessment, a protected external audit archive, hardware-backed key custody and production identity recovery are outside this demonstration.
