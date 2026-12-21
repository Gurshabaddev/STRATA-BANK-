DO $verify$
BEGIN
 IF NOT EXISTS (SELECT FROM reconciliation)
    OR EXISTS (SELECT FROM reconciliation WHERE legs<>2 OR net<>0)
    OR EXISTS (SELECT FROM gl_lines GROUP BY tx HAVING sum(paise)<>0)
    OR (SELECT sum(debit::numeric-credit::numeric) FROM trial_balance) IS DISTINCT FROM 0::numeric
 THEN RAISE EXCEPTION 'Restored database failed reconciliation';
 END IF;
END $verify$;
UPDATE sessions SET revoked=true WHERE NOT revoked;
SET ROLE strata;
SELECT dashboard(1,NULL)#>>'{me,role}' AS restored_role;
