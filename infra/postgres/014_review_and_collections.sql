-- An employee may change roles while a request is pending.
CREATE OR REPLACE FUNCTION review_request(u int,br int,permission_name text,b jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE x requests; c int; a int; p bigint; m int; action text:=b->>'decision'; result text;
BEGIN
 SELECT * INTO x FROM requests WHERE id=(b->>'id')::int AND branch=br FOR UPDATE;
 PERFORM ensure(x.id IS NOT NULL,'Request unavailable');
 result:='Request '||x.id||' • ';
 IF permission_name='counter' THEN
  PERFORM ensure(x.state='New','Already reviewed');
  IF x.kind IN ('Contact','Complaint','Cheque book','Support') THEN
   PERFORM ensure(action='Resolve','Resolution required');
   UPDATE requests SET state='Resolved',reviewer=u WHERE id=x.id;
   RETURN result||'Resolved';
  END IF;
  PERFORM ensure(action IN ('Verify','Reject'),'Choose verification outcome');
  IF action='Verify' THEN
   UPDATE kyc_documents SET verified_by=u,verified_at=now() WHERE request=x.id;
  END IF;
  IF action='Verify' AND EXISTS(SELECT FROM documents WHERE request=x.id) THEN
   PERFORM ensure(EXISTS(SELECT FROM document_reads WHERE request=x.id AND reader=u),'Open the supporting document before verification');
  END IF;
  UPDATE requests SET state=CASE WHEN action='Verify' THEN 'Verified' ELSE 'Rejected' END, reviewer=u WHERE id=x.id;
  RETURN result||action;
 END IF;
 PERFORM ensure(permission_name='review' AND x.state='Verified' AND x.creator IS DISTINCT FROM u AND action IN ('Approve','Reject'),'Manager review required');
 PERFORM ensure(x.reviewer IS DISTINCT FROM u,'A different reviewer must make the final decision');
 IF action='Reject' THEN UPDATE requests SET state='Rejected',reviewer=u WHERE id=x.id; RETURN result||'Rejected'; END IF;
 IF x.kind LIKE '%loan' THEN
  PERFORM 1 FROM interest_configurations WHERE kind=x.kind FOR SHARE;
  PERFORM ensure(NOT EXISTS(SELECT FROM loans l JOIN instalments i ON i.loan=l.id
    WHERE l.funding=(x.details->>'account')::int AND i.due<current_date AND i.payment IS NULL),'Resolve overdue instalments before approval');
  PERFORM ensure(EXISTS(SELECT 1 FROM assessments WHERE request=x.id AND decision='Eligible'),'Affordability review failed');
  PERFORM ensure((SELECT rate FROM assessments WHERE request=x.id)=(SELECT bps FROM interest_configurations WHERE kind=x.kind),'Pricing changed. Reassess before approval');
 END IF;
 c:=x.customer;
 a:=(x.details->>'account')::int;
 IF c IS NULL AND x.org IS NULL THEN
  PERFORM ensure(EXISTS(SELECT FROM kyc_documents WHERE request=x.id AND verified_by IS NOT NULL),'KYC required');
  INSERT INTO users(login,name,email,active) VALUES('app.'||x.id,x.details->>'name',x.details->>'email',false) RETURNING id INTO c;
  INSERT INTO user_roles VALUES(c,'Customer');
  INSERT INTO customers VALUES(c,br,'Verified');
  UPDATE requests SET customer=c WHERE id=x.id;
  a:=open_account(c,NULL,br,CASE WHEN x.kind IN ('Joint','Current') THEN x.kind ELSE 'Savings' END,nullif(x.details->>'joint','')::int);
  result:=result||'New customer app.'||x.id||' • ';
 END IF;
 PERFORM ensure(EXISTS(SELECT FROM accounts WHERE id=a AND branch=br),'Wrong account branch');
 IF x.kind IN ('Freeze','Unfreeze','Close') THEN
  PERFORM 1 FROM accounts WHERE id=a FOR UPDATE;
  PERFORM ensure((SELECT status FROM accounts WHERE id=a)<>'Closed','Account closed');
  PERFORM ensure(x.kind<>'Close' OR (balance(a)=0 AND NOT EXISTS(SELECT FROM orders WHERE (source=a OR target=a) AND state IN ('Pending','Scheduled'))
    AND NOT EXISTS(SELECT FROM deposits WHERE funding=a AND NOT settled) AND NOT EXISTS(SELECT FROM loans WHERE funding=a AND closed_at IS NULL)),'Outstanding balance or commitment');
  UPDATE accounts SET status=CASE x.kind WHEN 'Freeze' THEN 'Frozen' WHEN 'Unfreeze' THEN 'Active' ELSE 'Closed' END WHERE id=a;
 ELSIF x.kind IN ('Personal loan','Business loan') THEN
  p:=coalesce((x.details->>'amount')::bigint,10000000); m:=coalesce((x.details->>'months')::int,24);
  PERFORM create_loan(a,p,(SELECT bps FROM interest_configurations WHERE kind=x.kind),m);
  PERFORM post(u,(SELECT id FROM accounts WHERE kind='Treasury'),a,p,'Loan','Loan disbursement');
 ELSIF x.kind IN ('Debit card','Credit card') THEN
  INSERT INTO cards(account,kind,last4) VALUES(a,x.kind,lpad((x.id%10000)::text,4,'0'));
 END IF;
 UPDATE requests SET state='Approved',reviewer=u WHERE id=x.id;
 IF c IS NOT NULL THEN INSERT INTO notifications(recipient,message) VALUES(c,x.kind||' approved'); END IF;
 RETURN result||'Approved';
END $$;

-- Filter same-day failures before applying the work limit. A backlog of failed
-- collections must never prevent other eligible loans from being serviced.
CREATE OR REPLACE FUNCTION run_jobs() RETURNS int LANGUAGE plpgsql AS $$
DECLARE n int; l loans; seq int; failure text;
BEGIN
 n:=run_base_jobs();
 FOR l IN SELECT * FROM loans a WHERE a.autopay AND a.closed_at IS NULL AND EXISTS(SELECT FROM instalments WHERE loan=a.id AND due<=current_date AND payment IS NULL)
 AND (SELECT i.last_attempt FROM instalments i WHERE i.loan=a.id AND i.payment IS NULL ORDER BY i.n LIMIT 1) IS DISTINCT FROM current_date
 ORDER BY a.id LIMIT 100 FOR UPDATE SKIP LOCKED LOOP
  SELECT i.n INTO seq FROM instalments i WHERE i.loan=l.id AND i.payment IS NULL ORDER BY i.n LIMIT 1;
  BEGIN
   PERFORM settle_loan(NULL,l.id); n:=n+1;
  EXCEPTION WHEN raise_exception THEN
   failure:=SQLERRM;
   UPDATE instalments SET last_attempt=current_date,reason=failure WHERE loan=l.id AND instalments.n=seq;
   INSERT INTO notifications(recipient,message) SELECT customer,'EMI payment failed for loan '||l.id FROM account_holders WHERE account=l.funding;
   INSERT INTO audit_logs(branch,org,action,subject) SELECT branch,org,'EMI collection failed',l.id::text FROM accounts WHERE id=l.funding;
  END;
 END LOOP;
 PERFORM cycle_cards();
 INSERT INTO worker_status VALUES('scheduler',clock_timestamp(),n) ON CONFLICT(name) DO UPDATE SET heartbeat=clock_timestamp(),processed=worker_status.processed+excluded.processed;
 RETURN n;
END $$;
