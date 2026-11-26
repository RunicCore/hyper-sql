SELECT isbn, title, price_cents FROM books
ORDER BY /*sort :order title = title, isbn | cheapest = price_cents, isbn | priciest = price_cents DESC, isbn*/ title, isbn /*end*/
