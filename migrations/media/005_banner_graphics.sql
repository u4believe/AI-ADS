-- Owners' own pictures for banners (an emoji, icon or cut-out), kept apart from the studio's reference pictures.
DO $$
DECLARE c TEXT;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'brand_assets'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%kind%' LOOP
    EXECUTE format('ALTER TABLE brand_assets DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE brand_assets ADD CONSTRAINT brand_assets_kind_check CHECK (kind IN ('logo', 'product', 'screenshot', 'other', 'graphic'));
