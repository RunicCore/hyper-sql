UPDATE books SET
  /*if :title*/ title = :title, /*end*/
  /*if :blurb*/ blurb = :blurb, /*end*/
  /*if :price_cents*/ price_cents = :price_cents, /*end*/
  revision = revision + 1
WHERE isbn = :isbn
