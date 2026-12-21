CREATE FUNCTION intake(b jsonb,employee int DEFAULT NULL) RETURNS int LANGUAGE plpgsql AS $$
DECLARE k int; br int:=(b->>'branch')::int; product text:=b->>'product';
BEGIN
 PERFORM ensure(product IN ('Savings','Current','Joint','Fixed','Recurring','Personal loan','Business loan','Credit card','Debit card','Contact','Complaint')
  AND length(trim(b->>'name')) BETWEEN 3 AND 90 AND (b->>'email') ~ '^[^@ ]{1,64}@[^@ ]{1,64}[.][a-zA-Z]{2,15}$'
  AND length(coalesce(b->>'message',''))<=500 AND EXISTS(SELECT FROM branches WHERE id=br),'Check the application fields');
 IF employee IS NOT NULL THEN
  PERFORM ensure(EXISTS(SELECT FROM employees e JOIN user_roles ur ON ur.user_id=e.id WHERE e.id=employee AND ur.role='Employee' AND e.branch=br),'Branch access denied');
 END IF;
 INSERT INTO requests(creator,branch,kind,details)
 VALUES(employee,br,product,jsonb_build_object('name',b->>'name','email',b->>'email','message',b->>'message','joint',b->>'joint')) RETURNING id INTO k;
 IF product NOT IN ('Contact','Complaint') THEN
 INSERT INTO kyc_documents(request,label) VALUES(k,'Synthetic identity record • APP-'||k);
 END IF;
 INSERT INTO audit_logs(actor,branch,action,subject) VALUES(employee,br,'Application',k::text);
 RETURN k;
END $$;

CREATE FUNCTION review_request(u int,br int,permission_name text,b jsonb) RETURNS text LANGUAGE plpgsql AS $$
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
  UPDATE requests SET state=CASE WHEN action='Verify' THEN 'Verified' ELSE 'Rejected' END, reviewer=u WHERE id=x.id;
  RETURN result||action;
 END IF;
 PERFORM ensure(permission_name='review' AND x.state='Verified' AND x.creator IS DISTINCT FROM u AND action IN ('Approve','Reject'),'Manager review required');
 IF action='Reject' THEN UPDATE requests SET state='Rejected',reviewer=u WHERE id=x.id; RETURN result||'Rejected'; END IF;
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
    AND NOT EXISTS(SELECT FROM deposits WHERE funding=a AND NOT settled) AND NOT EXISTS(SELECT FROM loans WHERE funding=a)),'Outstanding balance or commitment');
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

CREATE FUNCTION bank_command(u int,o int,op text,b jsonb,idem uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
 role_name text; rights text[]; br int; a accounts; k int; t int; i jsonb; res text; reply jsonb;
 p bigint:=(b->>'amount')::bigint; m int:=(b->>'months')::int; prod text:=b->>'kind'; note text:=b->>'note';
 item int:=(b->>'id')::int; orig transactions; fingerprint jsonb:=jsonb_build_array(o,op,b); old receipts;
BEGIN
 SELECT ur.role,e.branch INTO role_name,br FROM users usr JOIN user_roles ur ON usr.id=ur.user_id LEFT JOIN employees e ON e.id=usr.id WHERE usr.id=u AND usr.active;
 PERFORM ensure(role_name IS NOT NULL,'Inactive user');
 IF o IS NOT NULL THEN
  SELECT role INTO role_name FROM organisation_users WHERE user_id=u AND org=o;
  PERFORM ensure(role_name IS NOT NULL,'Organisation access denied');
 ELSIF (SELECT portal FROM roles WHERE name=role_name)='business' THEN RAISE EXCEPTION 'Select an organisation'; END IF;
 SELECT coalesce(array_agg(permission),'{}') INTO rights FROM role_permissions WHERE role=role_name;
 INSERT INTO receipts(actor,key,payload) VALUES(u,idem,fingerprint) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
  SELECT * INTO old FROM receipts WHERE actor=u AND key=idem;
  PERFORM ensure(old.payload=fingerprint,'Idempotency key reused with different details');
  RETURN old.response;
 END IF;
 SELECT * INTO a FROM accounts WHERE id=(b->>'account')::int AND kind IN ('Savings','Current','Joint');
 CASE
 WHEN op='beneficiaries' AND rights && ARRAY['make','personal'] THEN
  PERFORM ensure(jsonb_array_length(b->'items') BETWEEN 1 AND 100,'Enter 1 to 100 beneficiaries');
  FOR i IN SELECT value FROM jsonb_array_elements(b->'items') LOOP
   SELECT id INTO t FROM accounts WHERE number=i->>'number' AND status='Active' AND kind IN ('Savings','Current','Joint');
   PERFORM ensure(t IS NOT NULL,'Invalid beneficiary account');
   INSERT INTO beneficiaries(owner_id,org,name,target) VALUES(CASE WHEN o IS NULL THEN u END,o,i->>'name',t);
  END LOOP;
  res:='Saved • available after 30 minutes';
 WHEN op='remove' AND rights && ARRAY['make','personal'] THEN
  DELETE FROM beneficiaries WHERE id=item AND (org=o OR (o IS NULL AND owner_id=u));
  PERFORM ensure(FOUND,'Beneficiary unavailable'); res:='Beneficiary removed';
 WHEN op='pay' AND rights && ARRAY['make','personal'] THEN
  PERFORM ensure(jsonb_array_length(b->'items') BETWEEN 1 AND (CASE WHEN o IS NULL THEN 1 ELSE 100 END),'Invalid batch size');
  res:='';
  FOR i IN SELECT value FROM jsonb_array_elements(b->'items') LOOP
   res:=concat_ws(' ',nullif(res,''),submit_payment(u,o,i));
  END LOOP;
 WHEN op='template' AND 'make'=ANY(rights) THEN
  PERFORM ensure(jsonb_array_length(b->'items') BETWEEN 1 AND 100 AND length(note) BETWEEN 1 AND 60,'Invalid template');
  INSERT INTO templates(org,name,items) VALUES(o,note,b->'items');res:='Template saved';
 WHEN op='check' AND rights && ARRAY['check','review'] THEN
  res:=check_payment(u,o,br,CASE WHEN o IS NULL THEN 'review' ELSE 'check' END,item,b->>'decision');
 WHEN op='policy' AND 'policy'=ANY(rights) THEN
  UPDATE organisations SET required=item WHERE id=o; res:='Future payment policy updated';
 WHEN op='deposit' AND 'personal'=ANY(rights) THEN
  PERFORM ensure(may_use(u,NULL,a.id,true) AND prod IN ('Fixed','Recurring') AND p>=50000,'Choose a funding account and at least INR 500');
  k:=open_account(u,NULL,a.branch,prod);
  INSERT INTO deposits(account,funding,contribution,bps,months) VALUES(k,a.id,p,(SELECT bps FROM interest_configurations WHERE kind=prod),m);
  res:=post(u,a.id,k,p,prod,'Open deposit');
 WHEN op='card' AND 'personal'=ANY(rights) THEN
  UPDATE cards SET blocked=(b->>'blocked')::boolean, spending_limit=p WHERE id=item AND may_use(u,NULL,account,true) AND p BETWEEN 0 AND 50000000;
  PERFORM ensure(FOUND,'Card or limit unavailable'); res:='Card controls updated';
 WHEN op='request' AND rights && ARRAY['personal','make'] THEN
  PERFORM ensure(may_use(u,o,a.id,true) AND prod IN ('Cheque book','Complaint','Support','Close','Debit card','Credit card','Personal loan','Business loan'),'Invalid service request');
  IF prod LIKE '%loan' THEN PERFORM ensure(p BETWEEN 10000 AND 10000000000 AND m BETWEEN 1 AND 120,'Invalid loan terms'); END IF;
  INSERT INTO requests(creator,customer,org,branch,kind,details) VALUES(u,CASE WHEN o IS NULL THEN u END,o,a.branch,prod,b) RETURNING id INTO k;
  res:='Service request #'||k;
 WHEN op='profile' AND 'personal'=ANY(rights) THEN
  PERFORM ensure(note ~ '^[^@ ]{1,64}@[^@ ]{1,64}[.][a-zA-Z]{2,15}$','Invalid email');
  UPDATE users SET email=note WHERE id=u; res:='Email updated';
 WHEN op='register' AND 'counter'=ANY(rights) THEN res:='Application #'||intake(b,u);
 WHEN op='lifecycle' AND 'counter'=ANY(rights) THEN
  PERFORM ensure(a.branch=br AND prod IN ('Freeze','Unfreeze','Close'),'Branch access denied');
  INSERT INTO requests(creator,customer,org,branch,kind,details,state) VALUES(u,(SELECT customer FROM account_holders WHERE account=a.id AND can_pay LIMIT 1),a.org,br,prod,b,'Verified');
  res:='Sent to manager';
 WHEN op='cash' AND 'counter'=ANY(rights) THEN
  PERFORM ensure(a.branch=br AND prod IN ('Cash deposit','Withdrawal') AND p BETWEEN 1 AND (SELECT per_payment FROM transaction_limits WHERE kind='counter'),'Invalid counter operation');
  t:=(SELECT id FROM accounts WHERE kind='Treasury');
  INSERT INTO orders(maker,branch,source,target,amount,rail,memo,required,state)
  VALUES(u,br,CASE WHEN prod='Withdrawal' THEN a.id ELSE t END,CASE WHEN prod='Withdrawal' THEN t ELSE a.id END,p,prod,coalesce(note,''),CASE WHEN p>=20000000 THEN 1 ELSE 0 END,'Pending') RETURNING id INTO k;
  res:=CASE WHEN p>=20000000 THEN 'Awaiting manager review' ELSE execute_order(k) END;
 WHEN op='review' AND rights && ARRAY['counter','review'] THEN res:=review_request(u,br,CASE WHEN role_name='Employee' THEN 'counter' ELSE 'review' END,b);
 WHEN op='reverse' AND 'control'=ANY(rights) THEN
  SELECT * INTO orig FROM transactions WHERE ref=b->>'ref' AND reversal_of IS NULL AND rail IN ('NEFT','IMPS','UPI','RTGS','Vendor','Salary','Cash deposit','Withdrawal') FOR UPDATE;
  PERFORM ensure(orig.id IS NOT NULL AND length(trim(note))>=5 AND NOT EXISTS(SELECT FROM transactions WHERE reversal_of=orig.id),'Invalid reversal');
  SELECT account,paise INTO k,p FROM ledger_entries WHERE tx=orig.id AND paise>0;
  SELECT account INTO t FROM ledger_entries WHERE tx=orig.id AND paise<0;
  res:=post(u,k,t,p,'Reversal',note,NULL,orig.id);
 WHEN op='case' AND rights && ARRAY['control','review'] THEN
  UPDATE fraud_alerts SET state=prod WHERE id=item AND (branch=br OR role_name='Administrator') AND prod IN ('Investigating','Resolved') AND length(trim(note))>=5;
  PERFORM ensure(FOUND,'Invalid case or note');
  INSERT INTO fraud_cases(alert,investigator,note) VALUES(item,u,note);res:='Investigation saved';
 WHEN op='user' AND rights && ARRAY['control','review'] THEN
  PERFORM ensure(item<>u AND ((role_name='Administrator') OR EXISTS(SELECT FROM employees e JOIN user_roles ur ON ur.user_id=e.id WHERE e.id=item AND e.branch=br AND ur.role='Employee')),'Cannot manage this user');
  UPDATE users SET active=(b->>'active')::boolean WHERE id=item AND password_hash IS NOT NULL;
  PERFORM ensure(FOUND,'Credentials required');
  UPDATE sessions SET revoked=true WHERE user_id=item; res:='Access updated and sessions revoked';
 WHEN op='rate' AND 'control'=ANY(rights) THEN
  UPDATE interest_configurations SET bps=item WHERE kind=prod; PERFORM ensure(FOUND,'Unknown product');res:='Rate updated';
 WHEN op='limit' AND 'control'=ANY(rights) THEN
  UPDATE transaction_limits SET per_payment=p,daily=(b->>'daily')::bigint WHERE kind=prod; PERFORM ensure(FOUND,'Unknown limit');res:='Limits updated';
 WHEN op='config' AND 'control'=ANY(rights) THEN
  UPDATE settings SET alerts=(b->>'alerts')::boolean,idle_minutes=item; res:='Settings saved';
 WHEN op='branch' AND 'control'=ANY(rights) THEN
  INSERT INTO branches(name,city,code) VALUES(note,b->>'city',b->>'code');res:='Branch added';
 WHEN op='revoke' THEN
  UPDATE sessions SET revoked=true WHERE user_id=u AND id=(b->>'session')::uuid; PERFORM ensure(FOUND,'Session unavailable'); res:='Session ended';
 ELSE RAISE EXCEPTION 'Permission denied';
 END CASE;
 INSERT INTO audit_logs(actor,branch,org,action,subject) VALUES(u,coalesce(br,a.branch),o,op,coalesce(item::text,k::text,prod,left(res,80)));
 reply:=jsonb_build_object('message',res);
 UPDATE receipts SET response=reply WHERE actor=u AND key=idem;
 RETURN reply;
END $$;
