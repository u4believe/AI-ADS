-- Each connected ad's daily results: one row per ad per day, the fastest-growing table by rows. Split by month, so
-- old months can be dropped at once and the daily sync and reports touch only recent months.
DO $$
DECLARE m date; first date; last date := date_trunc('month', now() + interval '3 months')::date;
BEGIN
  -- Already split by month (a new database made by 000_tables.sql): nothing to do.
  IF (SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relname = 'connected_ad_results' AND n.nspname = current_schema()) = 'p' THEN RETURN; END IF;
  ALTER TABLE connected_ad_results RENAME TO connected_ad_results_unpartitioned;
  ALTER INDEX connected_ad_results_pkey RENAME TO connected_ad_results_unpartitioned_pkey;
  
  CREATE TABLE connected_ad_results (LIKE connected_ad_results_unpartitioned INCLUDING DEFAULTS INCLUDING CONSTRAINTS) PARTITION BY RANGE (day);
  ALTER TABLE connected_ad_results ADD PRIMARY KEY (client_id, platform, account_id, ad_id, day);
  SELECT date_trunc('month', COALESCE(min(day), now()))::date INTO first FROM connected_ad_results_unpartitioned;
  m := first;
  WHILE m <= last LOOP
    EXECUTE format('CREATE TABLE %I PARTITION OF connected_ad_results FOR VALUES FROM (%L) TO (%L)', 'connected_ad_results_p' || to_char(m, 'YYYYMM'), m, (m + interval '1 month')::date);
    m := (m + interval '1 month')::date;
  END LOOP;
  CREATE TABLE connected_ad_results_p_default PARTITION OF connected_ad_results DEFAULT;
  INSERT INTO connected_ad_results SELECT * FROM connected_ad_results_unpartitioned;
  DROP TABLE connected_ad_results_unpartitioned;
  
  
END $$;
