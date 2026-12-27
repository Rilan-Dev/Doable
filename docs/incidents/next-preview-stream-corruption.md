# Next.js preview stream corruption

## Symptoms

The Urban Nexus editor displayed the Next.js error document after the preview initially rendered. The preview response and build-status endpoint both returned HTTP 200.

## Root cause

The HTML injection stream appended the visual-edit script when its 64 KiB buffer filled before the closing body marker. Large Next.js flight payloads can cross that boundary inside an inline script. Chromium reported a syntax error in a truncated `self.__next_f.push` script, followed by a failed hydration.

## Resolution

- Register the visual-edit bridge in the head and initialize it after DOM parsing.
- Stop injecting markup when a marker is absent at the buffer limit.
- Rewrite HTML URL attributes in a separate streaming transform that leaves script and style contents intact.
- Normalize inline CSS image URLs and dynamically added preview image and icon URLs.
- Recognize mobile menu buttons with text labels in navigation verification.

## Verification

The API build and focused stream tests passed. Chromium rendered the live Urban Nexus preview and opened Menu Screen Helper at desktop and mobile widths without page errors. The preview navigation fixture also passed in Chromium. Sample project image URLs returned HTTP 200.

The live browser check showed a blocked Cloudflare analytics beacon under the preview CSP. It did not prevent rendering or navigation. No customer source files were edited for this incident.

## Remaining work

The wider DUR migration still has open approval resumption, durable ordered chat parts, provider continuation metadata and business parity work. The authenticated AI editing workflow and full Compose image deployment remain unverified.
