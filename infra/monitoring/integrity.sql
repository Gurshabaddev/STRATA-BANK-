SELECT * FROM reconciliation WHERE legs<>2 OR net<>0;
SELECT id,kind,balance(id) FROM accounts WHERE kind<>'Treasury' AND balance(id)<0;
SELECT count(*) AS overdue FROM orders WHERE state='Scheduled' AND due<current_date;
SELECT min(at) AS oldest_unpublished FROM notifications WHERE NOT delivered;

SELECT tx FROM gl_lines GROUP BY tx HAVING sum(paise)<>0;
SELECT EXISTS(SELECT FROM worker_status WHERE name='scheduler' AND heartbeat>clock_timestamp()-interval '45 seconds') AS alive;
SELECT count(*) AS overdue_emi FROM instalments WHERE due<current_date AND payment IS NULL;
