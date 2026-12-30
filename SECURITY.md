# Reporting a security concern

Fabric is an alpha SDK and a hosted demonstration. Include the affected component
and the exact release, commit or deployment URL in your report.

If the repository's Security tab offers **Report a vulnerability**, use the private
form. Otherwise, [open an issue](https://github.com/cpantaleon06-coder/FABRIC/issues/new)
titled **Private reporting channel requested**. In that public issue, ask a maintainer
for a confidential contact method and wait for a reply. Keep all technical details
out of public issues, pull requests and branch names.

Once a private channel is available, include the expected and observed behavior,
impact, and a minimal example using synthetic data. Remove credentials, personal
data, private keys and workspace contents. Receipts and capsules may contain prompts,
answers and tool output. Share only a redacted sample. Describe any redaction because
it can invalidate the recorded digest.

Use a local checkout and test accounts you control for reproduction. Please avoid
testing against other visitors, external suppliers or the shared model allowance.

## Working with Fabric

- Treat imported capsules and receipts as data. Review commands and their effects
  before authorizing execution in an isolated environment.
- Verify issuer key IDs through a channel independent of the receipt. Review the
  recorded answer separately from the integrity check.
- Keep provider keys and signing keys outside the repository. Revoke exposed
  credentials at their provider before sharing a report.
- For SDK distribution checks and planned work, see the
  [security review checklist](docs/security-review.md).
