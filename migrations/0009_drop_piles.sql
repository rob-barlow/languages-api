-- The sites no longer sort verbs into piles (decision 0011): what a player knows is worked out from the answers log.
-- Nothing reads or writes this table any more, and its rows were never converted into levels, so it goes.
-- This cannot be undone: the old pile data is deleted.
DROP TABLE piles;
