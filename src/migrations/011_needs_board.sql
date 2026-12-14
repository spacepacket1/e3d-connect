-- Needs board: read-only browsing of published needs. Index only; no new columns in v1 (members-only; public need pages come later).
CREATE INDEX IF NOT EXISTS idx_needs_board ON needs(status, synthetic, created_at);
