-- @col value: number
SELECT isbn, value FROM book_facts WHERE fact = 'pages' AND typeof(value) IN ('integer', 'real') ORDER BY id
