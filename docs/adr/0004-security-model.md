# ADR-0004: Security and encryption model

- Status: Accepted
- Date: 2026-12-05

## Context

The console stores provider credentials, user identities, usage records, and optionally prompt content. The SDK makes outbound requests from a server on behalf of users. The build must define what is encrypted, what is not, and which controls are mandatory.

## Decision

### Key hierarchy

```
KMS master key (AWS KMS, GCP KMS, or Cloudflare Secrets Store)
  └─ workspace DEK (AES-256-GCM), wrapped and stored in Postgres
       └─ field ciphertext: provider keys, webhook secrets, signing keys
```

- Versioned DEKs with scheduled re-wrap and crypto-shred on workspace deletion.
- Decryption happens in memory only; plaintext credentials never enter logs, traces, or error bodies.
- API keys are stored as SHA-256 with a lookup prefix; user passwords use Argon2id.

### Transport and application

- TLS 1.3, HSTS with preload, HTTP/3.
- CSP with nonces, Trusted Types where supported, COOP/CORP, `frame-ancestors 'none'`.
- HMAC request signing with a replay cache; OIDC for CI; short-lived EdDSA sessions.
- SSRF guard on every outbound URL, including redirects and DNS rebinding.
- Per-workspace rate limits and quotas; Turnstile on signup.
- Audit events append-only with a hash chain, exported to immutable storage.

### Supply chain

- Frozen lockfile, `minimumReleaseAge`, no install scripts.
- OSV-Scanner, Semgrep, CodeQL, secret scanning, SBOM, npm provenance.

## Non-goals

- **True end-to-end encryption of prompts.** Server-side provider calls require the server to read prompts. Field-level encryption protects data at rest; it is not E2EE. This is documented for users.
- **Bring-your-own KMS** in v1; the interface is designed for it but only one provider ships.
- **SOC 2 certification** in v1; controls are implemented and evidenced, certification follows if needed.

## Consequences

- Losing the KMS master key makes stored credentials unrecoverable; backups and rotation drills are mandatory.
- Every new stored secret must go through the envelope-encryption module; review checklist item.
- A security review is a release gate from M5 onward.
