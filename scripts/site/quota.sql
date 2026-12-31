CREATE TABLE IF NOT EXISTS fabric_quota (
  day TEXT NOT NULL,
  visitor TEXT NOT NULL,
  calls INTEGER NOT NULL CHECK (calls BETWEEN 1 AND 100),
  PRIMARY KEY (day, visitor)
);
