# FlupFlap iOS release

The checked-in runner comes from Flutter 3.47.1 (6655482ec06e547f90abf8ae7590466f4415978d).
Its upstream license is retained in `ios/FLUTTER_TEMPLATE_LICENSE`.
Use CocoaPods (`flutter config --no-enable-swift-package-manager`). iOS 15 or later is required.

## Apple registration

- App Store Connect: FlupFlap Recharge, Apple ID `6826289851`.
- Bundle ID: `com.ticash.flupflap`.
- Team: `7P2QSN66T7`. TiCash-app LLC organization migration remains incomplete;
  do not infer completion from the enrollment acceptance email.
- Distribution profile: `FlupFlap Recharge App Store`, created October 23, 2026.
- App Store version draft: `1.0.4`. On December 25, 2026 the latest uploaded and
  selected build was `12` (upload Complete; Prepare for Submission). Build `13`
  is the next candidate only if a fresh App Store Connect check still shows it unused.

## Latest verified release gates (December 25, 2026)

- EU Digital Services Act trader status is Active.
- The official ANSSI attestation for dossier `34936802` is already uploaded to Apple
  and remains In Review. Build 12 still shows Missing Compliance. Preserve France/EU
  and the accurate standard-encryption answers; do not upload unsigned drafts or
  create a duplicate ANSSI declaration.
- The new Shared Location and Dating and Relationships age-rating answers are No.
  Device ID collection is disclosed for App Functionality, linked to the user and
  not used for tracking, matching the random installation identifier used for fraud controls.
- Organization enrollment was accepted on November 24, but the agreement
  was not completed. The account still shows Individual with benefits disabled and
  a team lookup error. The existing Apple Support case needs to resolve the
  existing enrollment/assignment. Do not submit a duplicate or accept legal terms
  without the required account-holder confirmation.
- Review credentials are populated, but their validity and physical iPhone/iPad
  registered-login/checkout-return acceptance are not independently verified.
- A new signed build must include the current profile editing and authentication
  fixes; build 12 predates those changes. No public iOS release is confirmed.

The current CI workflow builds simulator and unsigned device release apps and runs native
checkout/privacy boundary tests. **Its artifacts cannot be uploaded to TestFlight.**
The original complete Flutter regression suite remains in Bundle UI review.

`FlupFlap signed iOS review build` is a separate manual workflow, restricted in code to
`main` and the existing protected `flupflap-ios-release` GitHub environment. It uses
environment secrets `FLUPFLAP_IOS_P12_BASE64`, `FLUPFLAP_IOS_P12_PASSWORD` and
`FLUPFLAP_IOS_PROFILE_BASE64`. Preserve the environment's protection; do not print,
download or copy the secret values into source, reports or ordinary artifacts.
It validates the profile/team/certificate fingerprint and expiration, imports
the key into a temporary keychain, builds and verifies an IPA, and always removes its
temporary signing material. The signed IPA artifact expires after seven days. This
workflow does not create an App Store Connect API key or upload/submit to Apple.

The existing `FlupFlap upload verified iOS build` workflow separately verifies the
successful main-branch signing run and exported app, runs Apple's `altool` validation,
then uploads. Processing completion must be checked in App Store Connect; an upload
success alone does not establish TestFlight availability or App Review submission.
The previously successful signing/upload runs are `40416316268` and `40416723882`
(build 12, source `bebbfeaaf103f7a9ab00d7fc045bde74a457583d`). Their seven-day
artifact retention is not durable release storage; do not claim an expired artifact
was freshly downloaded or rehashed.

## Native behavior

The iOS customer-actions channel implements the same checkout, sharing and privacy actions
as Android. Checkout opens only validated HTTPS Stripe Checkout URLs. The `flupflap` URL
scheme routes checkout return, referral and password-reset links through the existing Dart router.
The existing mobile return page chooses the registered scheme on iPhone/iPad, including
iPadOS desktop mode, while preserving Android intent links and the website fallback.
Manual iPhone/iPad links also work without JavaScript. Deploy that backend change before
iOS TestFlight checkout verification. No provider or fee contract is changed. Payment state
still comes from the backend, never from URL parameters.

Secure storage uses the app's own default keychain access group. No shared app group,
Apple Pay entitlement, push service or new customer-data permission is enabled.

## Before signing and submitting

1. Obtain explicit approval before giving a build runner access to the distribution key.
   Keep the password-protected PKCS#12, its password and provisioning profile in an approved
   encrypted release secret store. Never commit them or include them in build artifacts/logs.
2. Import signing material into an ephemeral macOS keychain, install the verified profile,
   set manual distribution signing for this bundle ID/team, and export an App Store Connect IPA.
   Remove the keychain/profile and temporary private files even when a build fails.
3. Inspect the final IPA entitlements, bundle ID, version, certificate/profile match and production
   API configuration. Use the App Store Connect upload workflow approved by the account holder.
   Record the source SHA, Xcode/SDK versions and IPA SHA-256. Apple's current minimum
   is Xcode 26 or later with the iOS/iPadOS 26 SDK or later; check the actual runner
   rather than assuming `macos-latest` guarantees a particular selected Xcode.
4. Complete TestFlight checks on an iPhone: guest and account login, secure token persistence,
   Airtime/Bundles quotes, checkout/browser return, failure/cancel recovery, SMS/WhatsApp/share
   availability and account-deletion links. Use controlled test payments; do not spend real funds
   without a separate authorized transaction.
5. Audit the bundled SDKs and App Privacy answers. Build 10 passed upload validation but Apple
   rejected processing with ITMS-90683 because the former whole-TiCash dependency bundled
   an unused identity SDK. FlupFlap now depends only on `recharge_core`; CI verifies that no
   Didit plugin/framework is present. TiCash retains its working identity SDK. Use a new build
   number (11 or higher), and verify Apple processing before declaring TestFlight ready.
6. Capture actual iPhone/iPad store screenshots and complete age rating, content rights,
   review access, export compliance and EU trader information using verified facts.

App Store Connect shows the Free Apps Agreement as Active (New Agreement Available).
The updated Developer Program License Agreement still requires account-holder review.
Do not claim organization conversion, export approval, review submission or publication
without fresh Apple evidence.
