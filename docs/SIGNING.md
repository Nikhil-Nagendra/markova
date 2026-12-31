# Signing Markova builds

Unsigned apps install fine, but macOS and Windows warn people first. Signing removes those warnings. The build workflow signs automatically once the secrets below exist in the GitHub repository (Settings > Secrets and variables > Actions).

## Free options

- **macOS:** there is no free way to remove the warning. Notarization needs the paid Apple Developer Program. Release builds are ad-hoc signed, which is free and keeps the app launchable on Apple silicon, but proves nothing about who made it.
- **Windows:** [SignPath Foundation](https://signpath.org/terms.html) signs open-source projects for free. You apply, they review (new projects with little visibility can be refused), and the publisher shown is SignPath Foundation.
- **Windows:** the Microsoft Store has [free registration for individuals](https://storedeveloper.microsoft.com). Store apps are signed by Microsoft. This needs identity verification and an app submission.

## macOS: sign and notarize

Needs an Apple Developer Program membership (99 USD a year).

1. In Xcode or the Apple Developer site, create a **Developer ID Application** certificate and export it from Keychain Access as a `.p12` file with a password.
2. Create an app-specific password at appleid.apple.com (Sign-In and Security > App-Specific Passwords).
3. Add these secrets:

| Secret | Value |
| --- | --- |
| `APPLE_CERTIFICATE` | the `.p12` file as base64: `base64 -i cert.p12 \| pbcopy` |
| `APPLE_CERTIFICATE_PASSWORD` | the `.p12` password |
| `APPLE_SIGNING_IDENTITY` | e.g. `Developer ID Application: Your Name (TEAMID)` |
| `APPLE_ID` | your Apple ID email |
| `APPLE_PASSWORD` | the app-specific password |
| `APPLE_TEAM_ID` | the 10-character team ID from the developer site |

`APPLE_SIGNING_IDENTITY` overrides the ad-hoc `-` identity in `tauri.conf.json`. The build then signs the app, sends it to Apple to be notarized (an automated malware check, a few minutes), and attaches Apple's approval to the DMG.

## Windows: Azure Trusted Signing

About 10 USD a month. Cheaper and simpler than buying a certificate.

1. In the Azure portal, create a **Trusted Signing** account and a certificate profile (public trust). Identity validation takes a few days.
2. Create an app registration with a client secret, and give it the *Trusted Signing Certificate Profile Signer* role on the account.
3. Add these secrets: `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID`, `TRUSTED_SIGNING_ENDPOINT` (for example `https://eus.codesigning.azure.net`), `TRUSTED_SIGNING_ACCOUNT`, `TRUSTED_SIGNING_PROFILE`.

Windows SmartScreen may still warn for the first few hundred downloads of a new app, until it builds a reputation.

Keys never go into the repository. They only live in GitHub's encrypted secrets.
