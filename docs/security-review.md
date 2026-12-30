# Security review checklist

This branch starts from the Fabric alpha SDK. Record review evidence by commit.
Keep sensitive findings in the private reporting process described in [SECURITY.md](../SECURITY.md).

## Automated SDK checks

Run `pnpm install --frozen-lockfile` and `pnpm pack-check`. For a focused test,
run `node --test scripts/check-sdk-contents.test.mjs`.

The package check installs both local archives with npm lifecycle scripts disabled.
Before importing Fabric it checks the installed package names and private flags,
rejects installation hooks and checks file paths against expected build outputs.
Tests use a temporary fixture with a dummy environment file and an unexpected hook.
The check also exercises JavaScript consumers, TypeScript declarations, capsule
integrity and rejection of an invalid receipt.

These checks cover Fabric's own installed files. They skip nested dependencies and
allow compiled modules directly under dist. They do not inspect code for secrets,
audit transitive dependencies or authenticate the publisher.

## Follow-up work

- [ ] **Reporting.** Confirm a private contact route with the repository owner.
      Verify the route from a contributor account before documenting it as active.
- [ ] **Dependencies.** Review lockfile changes and third-party notices. Record
      dependency versions and any accepted exceptions with an owner and review date.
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
