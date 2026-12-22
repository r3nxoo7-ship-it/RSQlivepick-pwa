-- Saves the odds and main live numbers at the moment each pick fires,
-- so later analysis can compare "chance it wins" with "price offered".
ALTER TABLE triggered_matches ADD COLUMN IF NOT EXISTS snapshot JSONB;
