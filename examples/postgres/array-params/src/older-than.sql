SELECT id FROM posts WHERE posted < timestamp '2026-01-01' - :age::interval ORDER BY id
