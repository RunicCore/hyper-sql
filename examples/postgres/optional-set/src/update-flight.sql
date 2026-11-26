UPDATE flights SET
  /*if :destination*/ destination = :destination, /*end*/
  /*if :gate*/ gate = :gate, /*end*/
  /*if :seats*/ seats = :seats, /*end*/
  revision = revision + 1
WHERE number = :number
