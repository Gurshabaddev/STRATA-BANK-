-- All debits and credits use this primitive. Only the migration owner can call it directly.
CREATE FUNCTION post(u int,src int,dst int,p bigint,channel text,note text,oid int DEFAULT NULL,undo bigint DEFAULT NULL,stamp timestamptz DEFAULT now())
RETURNS text LANGUAGE plpgsql AS $$
DECLARE t transactions; a accounts; b accounts; lim transaction_limits; spent bigint; scope text;
BEGIN
 PERFORM ensure(src<>dst AND p BETWEEN 1 AND 1000000000000,'Invalid amount or destination');
 PERFORM 1 FROM accounts WHERE id IN (src,dst) ORDER BY id FOR UPDATE;
 SELECT * INTO a FROM accounts WHERE id=src;
 SELECT * INTO b FROM accounts WHERE id=dst;
 PERFORM ensure(a.status='Active' AND b.status='Active','Account unavailable');
 IF a.kind<>'Treasury' THEN
  PERFORM ensure(balance(src)>=p,'Insufficient funds');
  IF undo IS NULL AND channel<>'Maturity' THEN
   scope:=CASE WHEN channel='Withdrawal' THEN 'counter' WHEN a.org IS NULL THEN 'personal' ELSE 'business' END;
   SELECT * INTO lim FROM transaction_limits WHERE kind=scope;
   SELECT coalesce(-sum(e.paise),0) INTO spent FROM ledger_entries e JOIN transactions j ON j.id=e.tx
    WHERE e.account=src AND e.paise<0 AND j.at>=date_trunc('day',now(),'Asia/Kolkata') AND j.reversal_of IS NULL;
   PERFORM ensure(p<=lim.per_payment AND spent+p<=lim.daily,'Transaction limit exceeded');
  END IF;
 END IF;
 PERFORM ensure(channel<>'RTGS' OR p>=20000000,'RTGS minimum is INR 2,00,000');
 INSERT INTO transactions(actor,rail,memo,order_id,reversal_of,at) VALUES(u,channel,note,oid,undo,stamp) RETURNING * INTO t;
 INSERT INTO ledger_entries VALUES (t.id,src,-p),(t.id,dst,p);
 IF p>=20000000 AND channel NOT IN ('Opening','Interest') THEN
  INSERT INTO fraud_alerts(tx,branch,reason) VALUES(t.id,coalesce(a.branch,b.branch),'Large transfer for review');
 END IF;
 IF (SELECT alerts FROM settings) THEN
  INSERT INTO notifications(recipient,message)
  SELECT DISTINCT customer,channel||' • '||left(t.ref,14) FROM account_holders WHERE account IN(src,dst);
 END IF;
 INSERT INTO audit_logs(actor,branch,org,action,subject) VALUES(u,coalesce(a.branch,b.branch),coalesce(a.org,b.org),'Posted '||channel,t.ref);
 RETURN t.ref;
END $$;

CREATE FUNCTION execute_order(k int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE x orders; result text;
BEGIN
 SELECT * INTO x FROM orders WHERE id=k FOR UPDATE;
 PERFORM ensure(x.state IN ('Pending','Scheduled') AND (SELECT count(*) FROM approvals WHERE order_id=k AND decision='Approve')>=x.required,'Approvals outstanding');
 IF x.due>current_date THEN UPDATE orders SET state='Scheduled' WHERE id=k; RETURN 'Scheduled'; END IF;
 BEGIN
  PERFORM ensure((SELECT active FROM users WHERE id=x.maker),'Maker disabled');
  IF x.rail NOT IN ('Withdrawal','Cash deposit') THEN
   PERFORM ensure(may_use(x.maker,x.org,x.source,true),'Debit permission required');
  END IF;
  result:=post(x.maker,x.source,x.target,x.amount,x.rail,x.memo,x.id);
  UPDATE orders SET state='Posted' WHERE id=k;
  RETURN result;
 EXCEPTION WHEN raise_exception THEN
  UPDATE orders SET state='Failed',reason=SQLERRM WHERE id=k;
  INSERT INTO audit_logs(actor,branch,org,action,subject) VALUES(x.maker,x.branch,x.org,'Failed payment',k::text);
  INSERT INTO notifications(recipient,message) VALUES(x.maker,'Payment '||k||' failed. '||SQLERRM);
  RETURN 'Failed • '||SQLERRM;
 END;
END $$;

CREATE FUNCTION submit_payment(u int,o int,b jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE a accounts; ben beneficiaries; k int; needed int; p bigint:=(b->>'amount')::bigint; mode text:=b->>'rail'; d date:=coalesce(nullif(b->>'due','')::date,current_date);
BEGIN
 SELECT * INTO a FROM accounts WHERE id=(b->>'source')::int;
 PERFORM ensure(may_use(u,o,a.id,true) AND a.kind IN ('Savings','Current','Joint') AND a.status='Active','Debit permission required');
 SELECT * INTO ben FROM beneficiaries WHERE id=(b->>'beneficiary')::int AND ((o IS NULL AND owner_id=u) OR org=o);
 PERFORM ensure(ben.id IS NOT NULL,'Beneficiary not found');
 PERFORM ensure(ben.ready_at<=now(),'Beneficiary is cooling down');
 PERFORM ensure(mode IN ('NEFT','IMPS','UPI','RTGS','Vendor','Salary') AND d BETWEEN current_date AND current_date+365 AND p>0,'Invalid payment');
 needed:=coalesce((SELECT required FROM organisations WHERE id=o),0);
 INSERT INTO orders(maker,org,branch,source,target,amount,rail,memo,due,required,state)
 VALUES(u,o,a.branch,a.id,ben.target,p,mode,coalesce(nullif(b->>'memo',''),ben.name),d,needed,'Pending') RETURNING id INTO k;
 IF needed>0 THEN
  INSERT INTO notifications(recipient,message) SELECT user_id,'Payment '||k||' awaits review' FROM organisation_users WHERE org=o AND role IN ('Approver','Finance Manager','Owner') AND user_id<>u;
  RETURN 'Pending approval #'||k;
 END IF;
 RETURN execute_order(k);
END $$;

CREATE FUNCTION check_payment(u int,o int,br int,authority text,k int,answer text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE x orders; votes int;
BEGIN
 SELECT * INTO x FROM orders WHERE id=k FOR UPDATE;
 PERFORM ensure(x.state='Pending' AND ((x.org=o AND authority='check') OR (x.org IS NULL AND x.branch=br AND authority='review')),'Approval not permitted');
 PERFORM ensure(x.maker<>u,'Self-approval prohibited');
 PERFORM ensure(NOT EXISTS(SELECT FROM approvals WHERE order_id=k AND actor=u),'Already reviewed');
 INSERT INTO approvals VALUES(k,u,answer,now());
 INSERT INTO audit_logs(actor,branch,org,action,subject) VALUES(u,x.branch,o,answer,k::text);
 IF answer='Reject' THEN UPDATE orders SET state='Rejected' WHERE id=k; RETURN 'Rejected'; END IF;
 SELECT count(*) INTO votes FROM approvals WHERE order_id=k;
 IF votes<x.required THEN RETURN 'Approval recorded'; END IF;
 RETURN execute_order(k);
END $$;

CREATE FUNCTION open_account(c int,o int,br int,product text,joint int DEFAULT NULL) RETURNS int LANGUAGE plpgsql AS $$
DECLARE a int:=nextval('accounts_id_seq');
BEGIN
 PERFORM ensure(num_nonnulls(c,o)=1,'Account holder required');
 INSERT INTO accounts(id,number,kind,branch,org) VALUES(a,'5102'||lpad(a::text,8,'0'),product,br,o);
 IF c IS NOT NULL THEN INSERT INTO account_holders VALUES(a,c,true); END IF;
 IF product='Joint' THEN
  PERFORM ensure(joint<>c AND EXISTS(SELECT FROM customers WHERE id=joint AND branch=br AND kyc='Verified'),'Verified second holder required');
  INSERT INTO account_holders VALUES(a,joint,false);
 END IF;
 RETURN a;
END $$;
CREATE FUNCTION create_loan(a int,p bigint,r int,m int) RETURNS int LANGUAGE plpgsql AS $$
DECLARE k int; principal bigint; outstanding bigint:=p; cost bigint; emi bigint;
BEGIN
 PERFORM ensure(p BETWEEN 10000 AND 10000000000 AND m BETWEEN 1 AND 120,'Invalid loan terms');
 -- Monthly annuity with integer paise. Final payment absorbs the rounding difference.
 emi:=CASE WHEN r=0 THEN p/m ELSE ceil(p::numeric*r*power((120000+r)::numeric,m)/(120000*(power((120000+r)::numeric,m)-power(120000::numeric,m))))::bigint END;
 INSERT INTO loans(funding,amount,bps,months) VALUES(a,p,r,m) RETURNING id INTO k;
 FOR i IN 1..m LOOP
  cost:=interest(outstanding,r,1);
  principal:=CASE WHEN i=m THEN outstanding ELSE least(outstanding,emi-cost) END;
  INSERT INTO instalments VALUES(k,i,current_date+make_interval(months=>i),principal,cost);
  outstanding:=outstanding-principal;
 END LOOP;
 RETURN k;
END $$;
CREATE FUNCTION run_jobs() RETURNS int LANGUAGE plpgsql AS $$
DECLARE k int; d deposits; amount_due bigint; treasury int:=(SELECT id FROM accounts WHERE kind='Treasury'); n int:=0;
BEGIN
 FOR k IN SELECT id FROM orders WHERE state='Scheduled' AND due<=current_date ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED LOOP
  PERFORM execute_order(k); n:=n+1;
 END LOOP;
 FOR d IN SELECT * FROM deposits WHERE NOT settled AND start_date+make_interval(months=>paid)<=current_date FOR UPDATE SKIP LOCKED LOOP
  BEGIN
   IF d.paid<d.months AND (SELECT kind FROM accounts WHERE id=d.account)='Recurring' THEN
    PERFORM post(NULL,d.funding,d.account,d.contribution,'Recurring','Monthly instalment');
    UPDATE deposits SET paid=paid+1 WHERE account=d.account;
   ELSIF d.start_date+make_interval(months=>d.months)<=current_date THEN
    SELECT sum(interest(d.contribution,d.bps,d.months-i)) INTO amount_due FROM generate_series(0,d.paid-1) i;
    IF amount_due>0 THEN PERFORM post(NULL,treasury,d.account,amount_due,'Interest','Maturity interest'); END IF;
    PERFORM post(NULL,d.account,d.funding,balance(d.account),'Maturity','Deposit redemption');
    UPDATE deposits SET settled=true WHERE account=d.account;
    UPDATE accounts SET status='Closed' WHERE id=d.account;
   END IF;
  EXCEPTION WHEN raise_exception THEN CONTINUE;
  END;
 END LOOP;
 RETURN n;
END $$;
