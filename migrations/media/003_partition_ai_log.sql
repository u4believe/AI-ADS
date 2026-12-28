-- Media's own AI request log, split by month like core's (migrations/026_partition_ai_log.sql).
DO $$
DECLARE m date; first date; last date := date_trunc('month', now() + interval '3 months')::date;
BEGIN
  -- Already split by month (a new database made by 000_tables.sql): nothing to do.
  IF (SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relname = 'ai_requests' AND n.nspname = current_schema()) = 'p' THEN RETURN; END IF;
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
