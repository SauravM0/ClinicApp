-- Shared operational throttling state; identifiers are stored only as SHA-256 bucket keys.
CREATE UNLOGGED TABLE login_rate_limit (
  bucket_key text PRIMARY KEY CHECK (bucket_key ~ '^[a-f0-9]{64}$'),
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  expires_at timestamptz NOT NULL
);

CREATE INDEX login_rate_limit_expiry ON login_rate_limit(expires_at);
REVOKE ALL ON login_rate_limit FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON login_rate_limit TO clinic_app;
