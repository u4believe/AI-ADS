-- The AI request log grows with every AI call and keeps each prompt and answer in full. It becomes a table split by
-- month (partitions), so old months can be dropped in an instant instead of deleted row by row, and queries on
-- recent months read only those (src/platform/partitions.ts keeps months ahead ready and drops expired ones).
DO $$
DECLARE m date; first date; last date := date_trunc('month', now() + interval '3 months')::date;
BEGIN
  ALTER TABLE ai_requests RENAME TO ai_requests_unpartitioned;
  ALTER INDEX ai_requests_pkey RENAME TO ai_requests_unpartitioned_pkey;
  ALTER SEQUENCE ai_requests_id_seq OWNED BY NONE;
  CREATE TABLE ai_requests (LIKE ai_requests_unpartitioned INCLUDING DEFAULTS INCLUDING CONSTRAINTS) PARTITION BY RANGE (created_at);
  ALTER TABLE ai_requests ADD PRIMARY KEY (id, created_at);
  SELECT date_trunc('month', COALESCE(min(created_at), now()))::date INTO first FROM ai_requests_unpartitioned;
  m := first;
  WHILE m <= last LOOP
    EXECUTE format('CREATE TABLE %I PARTITION OF ai_requests FOR VALUES FROM (%L) TO (%L)', 'ai_requests_p' || to_char(m, 'YYYYMM'), m, (m + interval '1 month')::date);
    m := (m + interval '1 month')::date;
  END LOOP;
  CREATE TABLE ai_requests_p_default PARTITION OF ai_requests DEFAULT;
  INSERT INTO ai_requests SELECT * FROM ai_requests_unpartitioned;
  DROP TABLE ai_requests_unpartitioned;
  ALTER SEQUENCE ai_requests_id_seq OWNED BY ai_requests.id;
  CREATE INDEX ai_requests_client ON ai_requests (client_id, created_at); CREATE INDEX ai_requests_model ON ai_requests (model, created_at);
END $$;
