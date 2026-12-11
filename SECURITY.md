# Security policy

E3D-Connect handles sign-in codes, delegate tokens, private notes and consent decisions, so security reports are welcome.

**Please report vulnerabilities privately** using GitHub's "Report a vulnerability" (private security advisory) on this repository. Do not open a public issue for security problems.

Useful reports include: authorization bypasses (acting outside a delegate's scopes, reading another account's private data, seeing a profile that blocks you), consent bypasses (releasing contact details without acceptance), token/secret exposure, injection (SQL, HTML, header, prompt), SSRF, and denial of service.

We aim to acknowledge reports within a few days. Please give us reasonable time to fix before public disclosure. Only test against your own instance or the demo mode; do not test against someone else's deployment without permission.

Design notes that help a reviewer: `docs/connect-spec.md` (authorization model), `src/domain/domain.js` (`authorize`, op table), `src/domain/profiles.js` (`visibleProfileRow`, `viewProfile`), `test/authz.test.js`.
