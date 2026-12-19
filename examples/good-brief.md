# Slot booking for one barber shop

Users are walk-in customers of one shop; the owner is the only admin. Today
bookings happen by phone and the owner writes them in a notebook, which causes
double bookings about twice a week. V1 must let a customer pick a free slot,
enter a name and phone number, and get a confirmation page. Out of scope:
online payment, multiple shops, and staff scheduling are not in v1; they are
phase 2. Input is a form with name, phone and slot; invalid phone numbers are
rejected with a message. Output is a confirmation page for the customer and a
daily list for the owner. We store name, phone and slot in the existing
database and keep records for 90 days, then delete them. Access: customers
need no account and can only see their own booking; the owner logs in with a
password and can cancel any booking. Limits: maximum 40 bookings per day, a
slot already taken cannot be booked twice, empty name is rejected. If the
database is unavailable the customer sees an error, keeps their typed input,
and can retry; we never show a confirmation for a booking that was not saved.
Success: double bookings drop to zero and at least 50% of bookings come
through the page within 30 days. Constraint: must run on the existing free
hosting and launch by Friday; budget is zero for new services.
