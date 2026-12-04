# Noble Marketplace staging schema baseline

`noble-production-schema-baseline.sql` is a schema-only snapshot exported from the Noble Marketplace production database on 4 December 2026.

- It contains table definitions, constraints, indexes, RLS policies, routines, triggers and grants.
- It contains no production rows, customer records, passwords, API keys or other secrets.
- Use it only to seed the separate, empty Noble staging Supabase project before applying the new PR migrations.
- Do not move this file into `supabase/migrations`: it represents the already-applied production schema and would conflict with replaying the historical migration sequence.
- The original 16 production migration SQL statements have been restored under `supabase/migrations` from the production migration history table.
