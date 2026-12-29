-- 112_analytics_google_analytics.sql
--
-- Optional Google Analytics 4 Measurement ID per project (Lovable-style
-- "connect Google Analytics" connector). When set, the published/preview HTML
-- served for the project gets the standard gtag.js snippet injected, so owners
-- can keep using GA alongside Orbin's built-in visitor analytics.

ALTER TABLE analytics_settings
  ADD COLUMN IF NOT EXISTS google_analytics_id text;

COMMENT ON COLUMN analytics_settings.google_analytics_id IS
  'GA4 Measurement ID (G-XXXXXXX). NULL/empty = Google Analytics not connected.';
