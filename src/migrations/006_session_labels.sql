-- SPDX-License-Identifier: AGPL-3.0-only
-- A short, non-identifying label for each browser session ("Chrome on macOS") so people can recognise and end sessions.
ALTER TABLE sessions ADD COLUMN label TEXT;
