# Security review checklist

This branch starts from the Fabric alpha SDK. Record review evidence by commit.
Keep sensitive findings in the private reporting process described in [SECURITY.md](../../.github/SECURITY.md).

## Automated SDK checks

Run `pnpm install --frozen-lockfile` and `pnpm pack-check`. For a focused test,
run `node --test scripts/build/check-sdk-contents.test.mjs`.

The package check installs both local archives with npm lifecycle scripts disabled.
Before importing Fabric it checks the installed package names and private flags,
rejects installation hooks and checks file paths against expected build outputs.
Each shipped module must have a matching source module. The schemas, runtime subset
and third-party notices must match the checked-in files byte for byte. Regression tests
cover an extra module, a modified schema, a dummy environment file and an unexpected hook.
The check also exercises JavaScript consumers, TypeScript declarations, capsule
integrity and rejection of an invalid receipt.

These checks cover Fabric's own installed files. They skip nested dependencies. They do not inspect code for secrets,
audit transitive dependencies or authenticate the publisher.

## Review record (2026-12-30 UTC)

- GitHub reported private vulnerability reporting enabled for FABRIC. The link in
  SECURITY.md leads to the private form. No test advisory was submitted.
- On top of `6f9d7da`, production dependencies had zero known advisories. The full
  audit listed five affected package entries across four advisories in test tooling.
  Vitest 4.1.12 replaced 3.2.7 and removed the old tinypool dependency. The updated
  lockfile passed `pnpm audit --prod` and `pnpm audit`. No exceptions were added.
- `pnpm audit signatures` verified registry signatures for 166 packages at review time.
  Repeat after lockfile changes. This check covers registry packages, not local tarballs.
- CI runs on security and main pushes and on pull requests. The two setup actions
  use Node 24 internally and are pinned to release commits. The application test
  environment remains Node 22. Browser installation uses the locked playwright-core.
  The audit step fails on high and critical advisories or registry errors.

## Follow-up work

- [ ] **Reporting.** Confirm form visibility from a separate contributor account
      without submitting a dummy advisory.
- [ ] **Dependencies.** Recheck advisories and registry signatures after dependency
      changes. Review the upstream AgentFacts license notice before registry publication.
- [ ] **Release provenance.** Confirm registry scope ownership before changing
      the alpha publication guard. Bind checksums to the reviewed release commit
      and verify them from a clean consumer checkout.
- [ ] **Data handling.** Review capsule, receipt and backup exports with synthetic
      fixtures. Document what leaves the browser and what survives a reload.
- [ ] **Consent.** Re-run the browser suite with both origins. Confirm that
      declining a supplier call sends no request and that the partner receives
      neither provider credentials nor the visitor's chat.
- [ ] **Recovery.** Record the previous working deployment and rehearse restoring
      it in staging. Keep credentials and private incident details out of Git.
