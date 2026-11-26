-- @one
SELECT pg_notify('events', :payload)
