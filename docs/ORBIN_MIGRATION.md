# Orbin migration

The active platform uses Orbin branding, @orbin packages, ORBIN environment variables and orbin-prefixed Docker resources. The original source snapshot, upstream attribution, historical migrations and vendor code remain intact.

## Before deploying

1. Set ORBIN_DOMAIN to your real domain. Replace the reserved orbin.example placeholder in deployment-specific URLs, DNS, TLS and reverse-proxy configuration.
2. Copy your existing environment into a secure backup. Rename applicable DOABLE_* keys to ORBIN_* while keeping their values, especially DOABLE_KEK and DOABLE_APP_PASSWORD. Never generate a replacement KEK for an existing encrypted database.
3. Check Compose project and volume names with docker volume ls. Renamed volumes can create empty databases. Explicitly map existing volumes or restore a tested database and files backup into a fresh installation. Confirm database roles and passwords before starting.
4. Update OAuth redirect URIs, allowed origins, webhooks, DNS and external integrations. Reconnect accounts if required.
5. Build and test in an isolated environment. Existing browser sessions and SDK imports may need migration. Review custom projects using @doable packages or /__doable routes.
6. Keep the previous deployment and backups available until login, previews, integrations, encryption and data access have been verified.

Do not run volume deletion or reset commands against production without a verified backup.
