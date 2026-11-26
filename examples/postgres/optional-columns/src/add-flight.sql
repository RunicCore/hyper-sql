INSERT INTO flights (number, destination /*if :seats*/, seats /*end*/ /*if :status*/, status /*end*/)
VALUES (:number, :destination /*if :seats*/, :seats /*end*/ /*if :status*/, :status /*end*/)
RETURNING number, destination, seats, status
