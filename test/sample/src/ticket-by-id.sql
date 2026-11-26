-- @one
-- @col status: 'open' | 'closed'
-- @col priority: 1 | 2 | 3
SELECT id, status, priority FROM tickets WHERE id = :id
