/**
 * Test support for the volume tests (row S241, backlog 243 d and 244 k): the planner statistics a volume test reads (`reltuples`, `relpages`, table and database sizes, the choice
 * between an index and a sequential scan) must be the ones its own `ANALYZE` produced, never the ones an autovacuum worker rewrote in the middle of the test (it runs when the
 * machine is loaded and the test is slow). Production keeps autovacuum on; a test database is private to its file, so switching it off for every table of the database is safe.
 */
export async function pinStatistics(client: { query(text: string): Promise<unknown> }): Promise<void> {
  await client.query(`
    DO $$ DECLARE t text;
    BEGIN
      FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
        EXECUTE format('ALTER TABLE public.%I SET (autovacuum_enabled = false)', t);
      END LOOP;
    END $$`);
}
