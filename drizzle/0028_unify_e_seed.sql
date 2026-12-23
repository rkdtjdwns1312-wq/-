-- Current member grades no longer distinguish E- from E. Historical events stay intact.
UPDATE ranking_members SET seed='E' WHERE seed='E-';
