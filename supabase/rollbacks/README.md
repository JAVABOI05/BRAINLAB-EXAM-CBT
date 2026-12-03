# Rollback SQL (not migrations)

Files here undo the proposed security migrations of the same version. They are **never** applied by
`supabase db push` and must **never** be copied into `supabase/migrations/` (rollback files placed there
share a version number with their forward migration and can collide or run out of order).

Run a rollback only after review, one file at a time, in reverse order of application.
Each file's header states which finding it re-opens.
