DO $$
BEGIN
    IF to_regclass('"Stations"') IS NOT NULL THEN
        INSERT INTO "Stations" ("Name", "Status")
        VALUES ('C80 Mini Calvet', 0)
        ON CONFLICT ("Name") DO NOTHING;
    ELSIF to_regclass('stations') IS NOT NULL THEN
        INSERT INTO stations (name, status)
        VALUES ('C80 Mini Calvet', 'Available')
        ON CONFLICT (name) DO NOTHING;
    ELSE
        RAISE EXCEPTION 'Stations table not found';
    END IF;
END $$;
