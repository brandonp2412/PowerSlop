# Provider onboarding adapters

Separate provider pricing, application, retailer acceptance, effective supply switch, account activation, payment authority and outgoing settlement. A comparison result never implies permission to switch.

The JavaScript interface in `providers/onboarding.mjs` exposes a registry and `prepareOnboarding(page, providerId, customer)`. Supply verified identity/property information at runtime from private configuration or the credential integration; use a fresh private browser context, never commit input files, screenshots, traces, mail bodies or secrets. Review the actual form and contract before explicitly authorizing automatic submission. Do not blindly retry an uncertain submission. A receipt is not retailer acceptance.

## Local Energy (residential)

- [Official form](https://switch.local.energy/en_NZ/sign-up), [terms](https://www.local.energy/terms-conditions).
- Required identity, ICP and address; select Residential, Low User/Standard, Weekly/Monthly. Optional credit consent requires separate explicit opt-in. No bank/card/direct-debit fields in the public form. Payment authority is independent and remains unverified until billing instructions arrive.
- Adapter prepares the form and verifies controls; terms stay unchecked in preview. The authorized runner accepts terms and submits exactly once. Receipt checker recognises the official thank-you page, not completed supply. Commercial and optional sensitive/dependency fields are not automated.
- Application receipt, optional separate credit consent, retailer acceptance, effective switch confirmation and first invoice are distinct stages.
- On switch confirmation, reconcile outgoing final invoice/credits and verify first incoming invoice and payment instructions. Do not assume direct debit transfers.
- Extend the registry for other providers following the same contract. Unsupported providers fail explicitly.

Run `node --test providers/local-energy-onboarding.test.mjs`. Live UI discovery performed on the blank official form; no duplicate application submitted. No customer-specific values belong in this document or adapter.

## Running a new customer's onboarding

Copy onboarding.example.json to data/onboarding.json (mode 0600); supply verified customer details, chosen plan and billing frequency. Preview with node onboard.mjs --prepare. After the customer explicitly approves the switch and the published terms, set both authorization flags, provider ID and a unique application ID. Credit-check consent is separately opt-in. Run node onboard.mjs --submit. The persistent private journal reserves the attempt before submission; do not change the ID to retry an uncertain attempt.

Copy onboarding-mail.example.json to data/onboarding-mail.json (mode 0600), set the same application ID, expected install address and trusted receiving MTA authentication configuration. Run python3 onboarding_mail.py --poll after mail synchronization, periodically if desired (e.g. every 15 minutes after mailbox synchronization). It stores authenticated application/credit-request/switch state and account details privately. The existing credit_consent.py helper supports separately approved, authenticated, one-shot YES responses; set autoReplyCreditConsent and smtpAccount in the mail configuration if the customer explicitly pre-authorizes a YES reply via creditCheckApproved. The poll creates the private credit-consent configuration automatically, refusing to overwrite a different existing configuration. The mail poll invokes the one-shot consent helper only for a pending credit request. The two observed DKIM signing domains are distinct; configure the trusted receiving MTA and exact signers. A switched supply does not establish payment authority. Follow the first invoice for payment instructions; a customer portal is not required.
