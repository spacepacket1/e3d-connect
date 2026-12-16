-- Why an introduction was suggested: a deterministic snapshot taken when the request is made (no model, nothing invented).
ALTER TABLE intro_requests ADD COLUMN match_json TEXT;
