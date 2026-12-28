# Security Scan Report — ubrnms
**Date:** December 7, 2026  
**Scan type:** Full (Secrets · Dependencies · SAST · IaC · Container)  
**Severity threshold:** Critical  
**Scanner:** Opsera DevSecOps (gitleaks 8.30.1 · npm audit · semgrep · checkov 3.2.510)

---

## Executive Summary

| Severity | Count |
|---|---|
| 🔴 Critical | 7 |
| 🟠 High | 11 |
| 🟡 Medium | 25 |
| 🔵 Low | 1 |
| **Total** | **44** |

### Risk Score: **77.7 / 100 — Critical Risk**

**Score Breakdown:**  
`Score = min(100, round(log10((7×100) + (11×30) + (25×10) + (1×3) + 1) × 25))`  
`= min(100, round(log10(1284) × 25))`  
`= min(100, round(3.108 × 25))`  
`= min(100, round(77.71)) = 77.7`

---

## 🔴 Critical Findings (7)

### 1. RSA Private Key in `.env` file — **[SECRETS]**
- **File:** `.env`
- **Tool:** gitleaks
- **Detail:** A live RSA private key (`-----BEGIN RSA PRIVATE KEY-----`) is present in the `.env` file at the repository root. This file is **not in `.gitignore`** and was detected on disk.
- **Risk:** If this file is ever committed (even accidentally) the private key is permanently in git history. Any developer who clones the repo can use it to forge JWT tokens and impersonate any user.
- **Remediation:**
  1. Add `.env` to `.gitignore` immediately.
  2. Rotate the RSA key pair — the current keys should be considered compromised.
  3. Use a secrets manager (HashiCorp Vault, AWS Secrets Manager) or environment injection at deploy time — never store key material in files.

---

### 2. SAML Signature Verification Bypass — `@node-saml/node-saml` **[DEPENDENCY]**
- **CVE:** GHSA-4mxg-3p6v-xgq3
- **Package:** `@node-saml/node-saml` (api-gateway)
- **Tool:** npm audit
- **Detail:** The SAML library has a signature verification vulnerability that can allow an attacker to forge SAML assertions and authenticate as any user without valid credentials.
- **Risk:** Complete authentication bypass — an unauthenticated attacker can gain admin access.
- **Remediation:** Upgrade `@node-saml/passport-saml` to `>= 5.1.1` (breaking major version change — review SAML config after upgrade).

---

### 3. SAML Signature Bypass (transitive) — `@node-saml/passport-saml` **[DEPENDENCY]**
- **CVE:** GHSA-4mxg-3p6v-xgq3 (transitive)
- **Package:** `@node-saml/passport-saml`
- **Tool:** npm audit
- **Remediation:** Same as #2 above.

---

### 4. Command Injection — `cross-spawn` **[DEPENDENCY]**
- **CVE:** GHSA-ghv9-86vm-4v8m
- **Package:** `cross-spawn`
- **Tool:** npm audit
- **Detail:** Command injection when spawning batch files on Windows systems. Affects build tooling and scripts.
- **Risk:** Arbitrary command execution during build/CI pipelines if attacker controls input to spawn calls.
- **Remediation:** Run `npm audit fix` — a non-breaking fix is available.

---

### 5. MongoDB Query Injection — `mongoose` **[DEPENDENCY]**
- **CVE:** GHSA-gg4r-jv3p-qx3c
- **Package:** `mongoose`
- **Tool:** npm audit
- **Detail:** Connection-level `sanitizeFilter` is not applied, allowing NoSQL injection via crafted query objects in operator expressions (`$where`, `$gt`, etc.).
- **Risk:** Attackers can bypass authentication or exfiltrate data by injecting MongoDB operators into query parameters.
- **Remediation:** Run `npm audit fix`. Also enable `sanitizeFilter: true` in mongoose connection options as a defence-in-depth measure.

---

### 6. IP Spoofing — `proxy-addr` **[DEPENDENCY]**
- **CVE:** GHSA-jqcg-44mw-7w3h
- **Package:** `proxy-addr`
- **Tool:** npm audit
- **Detail:** IPv4-mapped IPv6 addresses can bypass trust subnet checks, allowing an attacker to spoof their source IP and bypass IP-based access controls or rate limiting.
- **Risk:** Authentication/rate-limit bypass for any feature that trusts client IP address.
- **Remediation:** Run `npm audit fix`.

---

### 7. Path Traversal via Hardlink — `tar` **[DEPENDENCY]**
- **CVE:** GHSA-34x7-hfp2-rc4v
- **Package:** `tar`
- **Tool:** npm audit
- **Detail:** The `tar` package is vulnerable to arbitrary file creation/overwrite via hardlink path traversal. Exploitable when extracting user-supplied archives.
- **Risk:** An attacker who can supply a crafted tarball can overwrite arbitrary files on the server.
- **Remediation:** Run `npm audit fix`.

---

## 🟠 High Findings (11)

| # | Package / File | Issue | Fix |
|---|---|---|---|
| 1 | `services/api-gateway/tests/fixtures/test-private.pem` | Private key in test fixture committed to repo | Remove from repo; add `*.pem` to `.gitignore`; use generated keys in tests |
| 2 | `test-harness/device-simulator/tests/test_simulator.py` | Hardcoded API key `ultra-secret-key-abc123` in test file | Replace with env var or test-fixture generator |
| 3 | `test-harness/scenario-runner/tests/test_release_acceptance.py` | Hardcoded API keys `sk-abc123xyz` / `tok-abc123xyz` | Replace with env var or mock tokens |
| 4 | `axios` | Prototype pollution gadget in fetch adapter | `npm audit fix` |
| 5 | `body-parser` | DoS via invalid limit value silently disabling size enforcement | `npm audit fix` |
| 6 | `brace-expansion` | DoS via exponential-time expansion of `{}` groups | `npm audit fix` |
| 7 | `browserslist` | Unbounded memory growth via distinct query results → OOM | `npm audit fix` |
| 8 | `follow-redirects` | Array-form headers bypass cross-origin credential stripping | `npm audit fix` |
| 9 | `ip-address` | SSRF via leading-zero octet misparse (decimal vs octal) | `npm audit fix` |
| 10 | `@mapbox/node-pre-gyp` | `rimraf` path traversal in install scripts | Update `@mapbox/node-pre-gyp` |
| 11 | `services/parameter-poller` snmpGate | `math/rand` used instead of `crypto/rand` for security context | Replace with `crypto/rand` |

---

## 🟡 Medium Findings (25)

**npm moderate vulnerabilities (25):** Various packages with moderate-severity CVEs. Run `npm audit fix` to resolve automatically resolvable ones. Full list available via `npm audit` in the repo root and `frontend/` directories.

**IaC — Kubernetes (100 checks failed, most medium):**  
All findings are in `dev/k8s-local/infra.yaml` and test Dockerfiles. Key patterns:
- Missing liveness/readiness probes on nearly all services
- No CPU/memory resource limits set
- Containers running as root (no non-root user defined)
- No seccomp profiles applied
- `imagePullPolicy` not set to `Always`

**Note:** Most Dockerfile findings are in test harness containers (`test/snmpsim-*`, `test-harness/`) rather than production services — lower urgency.

---

## 🔵 Low Findings (1)

| File | Issue |
|---|---|
| `services/parameter-poller/internal/snmpadapter/snmp.go` L18 | Use of `math/rand` (non-cryptographic) — low severity for this context |

---

## Scan Coverage

| Scanner | Status | Findings |
|---|---|---|
| gitleaks (secrets) | ✅ Passed | 5 findings (2 critical, 3 high) |
| npm audit (dependencies) | ✅ Passed | 42 findings (6 critical, 11 high, 25 medium) |
| semgrep SAST (Go) | ✅ Passed | 1 finding (low) |
| semgrep SAST (Node.js) | ⚠️ Network restricted | Skipped (sandbox) |
| checkov IaC | ✅ Passed | 100 failed checks (0 critical, all medium) |
| Dockerfile hadolint | ⚠️ Not installed | Skipped |

---

## Remediation Plan

### Immediate (This Sprint)

1. **Add `.env` to `.gitignore`** — 5 minutes
2. **Rotate RSA key pair** — the current JWT signing keys must be considered exposed
3. **`npm audit fix`** in repo root and `frontend/` — resolves 5 of 7 critical CVEs automatically
4. **Upgrade `@node-saml/passport-saml` to 5.1.1** — resolves SAML auth bypass (review breaking changes)
5. **Remove `test-private.pem` from git history** using `git filter-branch` or BFG Repo Cleaner; add `*.pem` to `.gitignore`
6. **Replace hardcoded test keys** in `test_simulator.py` and `test_release_acceptance.py` with env-var-driven fixtures

### Next Sprint

7. Enable `sanitizeFilter: true` in mongoose connection config (defence-in-depth for NoSQL injection)
8. Add non-root USER to all production Dockerfiles
9. Add liveness/readiness probes to k8s manifests for critical services (api-gateway, inventory-service, auth-service)
10. Set CPU/memory resource limits on all k8s deployments

### Next Quarter

11. Replace `math/rand` with `crypto/rand` in parameter-poller SNMP adapter
12. Apply seccomp profiles to all k8s pods
13. Migrate secrets to a vault solution (HashiCorp Vault or AWS Secrets Manager)
14. Set up automated `npm audit` in CI pipeline to catch future CVEs before merge

---

*Report generated by Opsera DevSecOps · December 7, 2026*
