-- Admin-editable region and district lists for patient addresses (backlog 2026-11-21 item 6).
-- Until now the list was fixed in code (src/lib/somaliland.ts). The owner confirms the official
-- list (2026-11-21: merge of the backlog seed and the app list, Gabiley as its own region, plus
-- "Other" in the form); this seeds the Hargeisa Group Hospital organization with it. Administrators can add,
-- rename, reorder and deactivate entries later without a code change.
-- Additive only: two new tables and seed rows. Existing addresses keep their text values.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE hms.address_regions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 120),
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX address_regions_org_name_uq ON hms.address_regions (organization_id, lower(name));

CREATE TABLE hms.address_districts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES hms.address_regions(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 120),
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX address_districts_region_name_uq ON hms.address_districts (region_id, lower(name));

DO $$
BEGIN
  IF (SELECT count(*) FROM hms.organizations WHERE name = 'Hargeisa Group Hospital') <> 1 THEN
    RAISE EXCEPTION 'Address regions stopped: expected one Hargeisa Group Hospital organization';
  END IF;
END;
$$;

WITH seed(region, region_order, districts) AS (VALUES
  ('Maroodi Jeex', 1, ARRAY['Hargeisa', 'Baligubadle', 'Salahlay', 'Faraweyne']),
  ('Gabiley', 2, ARRAY['Gabiley', 'Arabsiyo', 'Wajaale', 'Dilla']),
  ('Awdal', 3, ARRAY['Borama', 'Zeila', 'Lughaya', 'Baki']),
  ('Sahil', 4, ARRAY['Berbera', 'Sheikh', 'Mandheera', 'Bulahar']),
  ('Togdheer', 5, ARRAY['Burao', 'Oodweyne', 'Buhoodle']),
  ('Sool', 6, ARRAY['Las Anod', 'Aynabo', 'Hudun', 'Taleh', 'Yagori']),
  ('Sanaag', 7, ARRAY['Erigavo', 'El Afweyn', 'Garadag', 'Badhan', 'Dhahar', 'Las Qoray'])
), regions AS (
  INSERT INTO hms.address_regions (organization_id, name, sort_order)
  SELECT o.id, s.region, s.region_order FROM seed s CROSS JOIN hms.organizations o WHERE o.name = 'Hargeisa Group Hospital'
  RETURNING id, name
)
INSERT INTO hms.address_districts (region_id, name, sort_order)
SELECT r.id, d.name, d.ord
FROM regions r JOIN seed s ON s.region = r.name
CROSS JOIN LATERAL unnest(s.districts) WITH ORDINALITY AS d(name, ord);

DO $$
BEGIN
  IF (SELECT count(*) FROM hms.address_regions) <> 7 OR (SELECT count(*) FROM hms.address_districts) <> 30 THEN
    RAISE EXCEPTION 'Address regions postflight failed: expected 7 regions and 30 districts';
  END IF;
END;
$$;

COMMIT;
