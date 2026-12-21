-- Hold the approved terms until the applicant explicitly funds the deposit.
CREATE FUNCTION validate_deposit_intent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.kind IN ('Fixed','Recurring') THEN
  PERFORM ensure((NEW.details->>'amount')::bigint BETWEEN 50000 AND 50000000 AND (NEW.details->>'months')::int BETWEEN 1 AND 120,'Deposit requires a valid contribution and term');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER validate_intent BEFORE INSERT ON requests FOR EACH ROW EXECUTE FUNCTION validate_deposit_intent();

CREATE INDEX staff_by_branch ON employees(branch);
CREATE INDEX request_scope ON requests(branch,state,id DESC);
CREATE INDEX notification_outbox ON notifications(id) WHERE NOT delivered;
CREATE INDEX card_unpaid ON bills(card,due) WHERE received<amount;
CREATE INDEX session_lookup ON sessions(user_id,expires DESC);
CREATE INDEX payments_by_org ON orders(org,id DESC);
CREATE INDEX account_turnover ON orders(source,created_at DESC);

CREATE OR REPLACE FUNCTION bank_command(u int,o int,op text,b jsonb,idem uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE instruction requests; booked int; r text; br int; k int; res text; a int; rec receipts; reply jsonb; fp jsonb:=jsonb_build_array(o,op,b);
 p bigint; org_id int; note text:=b->>'note'; kind text:=b->>'kind'; line jsonb; fx int; decision text:=b->>'decision';
BEGIN
 SELECT ur.role,e.branch INTO r,br FROM users usr JOIN user_roles ur ON ur.user_id=usr.id LEFT JOIN employees e ON e.id=usr.id WHERE usr.id=u AND usr.active;
 PERFORM ensure(r IS NOT NULL AND NOT EXISTS(SELECT FROM restrictions WHERE actor=u AND operation=op),'Permission denied');
 IF o IS NOT NULL THEN
  SELECT role INTO r FROM organisation_users WHERE user_id=u AND org=o;
  PERFORM ensure(r IS NOT NULL,'Organisation access denied');
 ELSIF (SELECT portal FROM roles WHERE name=r)='business' THEN RAISE EXCEPTION 'Select an organisation'; END IF;
 IF op NOT IN ('fund','repay','purchase','cardpay','restrict','trade','trade_review','quote','book','import','key_revoke','nominee','join','leave','reassess','mandate') THEN
  IF op='register' AND b->>'product' IN ('Personal loan','Business loan') THEN PERFORM ensure(b?'income','Supply income'); END IF;
  IF op='user' AND r='Administrator' THEN
   PERFORM ensure(NOT EXISTS(SELECT FROM user_roles WHERE user_id=(b->>'id')::int AND role='Administrator'),'Administrator accounts protected');
  END IF;
  RETURN operation_v2(u,o,op,b,idem);
 END IF;
 INSERT INTO receipts(actor,key,payload) VALUES(u,idem,fp) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
  SELECT * INTO rec FROM receipts WHERE actor=u AND key=idem;
  PERFORM ensure(rec.payload=fp,'Idempotency conflict');RETURN rec.response;
 END IF;
 k:=(b->>'id')::int;p:=(b->>'amount')::bigint;
 CASE
 WHEN op='fund' AND r='Customer' THEN
  PERFORM ensure(NOT EXISTS(SELECT FROM restrictions WHERE actor=u AND operation='deposit'),'Permission denied');
  SELECT * INTO instruction FROM requests WHERE id=k AND customer=u AND requests.kind IN ('Fixed','Recurring') AND state='Approved' FOR UPDATE;
  PERFORM ensure(FOUND,'Deposit application unavailable or already funded');
  a:=(b->>'account')::int;
  PERFORM ensure(may_use(u,NULL,a,true) AND EXISTS(SELECT FROM accounts WHERE id=a AND branch=instruction.branch AND accounts.kind IN ('Savings','Joint','Current')),'Funding account unavailable');
  p:=(instruction.details->>'amount')::bigint;
  booked:=open_account(u,NULL,instruction.branch,instruction.kind);
  INSERT INTO deposits(account,funding,contribution,bps,months) SELECT booked,a,p,bps,(instruction.details->>'months')::int FROM interest_configurations WHERE interest_configurations.kind=instruction.kind;
  res:=post(u,a,booked,p,instruction.kind,'Application #'||k);
  UPDATE requests SET state='Funded',details=details||jsonb_build_object('deposit',booked) WHERE id=k;
 WHEN op IN ('repay','mandate') AND r='Customer' THEN
  SELECT funding INTO a FROM loans WHERE id=k AND closed_at IS NULL;
  PERFORM ensure(may_use(u,NULL,a,true),'Loan unavailable');
  IF op='repay' THEN
   PERFORM 1 FROM loans WHERE id=k FOR UPDATE;
   PERFORM ensure((b->>'instalment')::int=(SELECT min(n) FROM instalments WHERE loan=k AND payment IS NULL),'Refresh the loan schedule before paying');
   res:=settle_loan(u,k);
  ELSE UPDATE loans SET autopay=(b->>'enabled')::boolean WHERE id=k;res:='Repayment mandate updated'; END IF;
 WHEN op IN ('purchase','cardpay') AND r='Customer' THEN
  SELECT account INTO a FROM cards WHERE id=k;
  PERFORM ensure(may_use(u,NULL,a,true),'Card unavailable');
  res:=card_post(u,k,CASE WHEN op='purchase' THEN 'Purchase' ELSE 'Repayment' END,p,note);
 WHEN op='nominee' AND r='Customer' THEN
  PERFORM ensure(may_use(u,NULL,k,true) AND length(trim(note)) BETWEEN 2 AND 80 AND length(kind) BETWEEN 2 AND 40,'Invalid nomination');
  PERFORM 1 FROM accounts WHERE id=k AND status='Active' FOR UPDATE;
  PERFORM ensure(FOUND,'Inactive account');
  DELETE FROM nominees WHERE account=k;
  INSERT INTO nominees(account,name,relation) VALUES(k,note,kind);
  res:='Nominee updated';
 WHEN op='restrict' AND r='Administrator' THEN
  PERFORM ensure(k<>u AND NOT EXISTS(SELECT FROM user_roles WHERE user_id=k AND role='Administrator') AND kind IN ('pay','cash','check','review','register','lifecycle','deposit','card','purchase','beneficiaries','api_key','trade','policy','assign','import','quote','book','request','template','profile'),'Invalid permission');
  IF (b->>'deny')::boolean THEN INSERT INTO restrictions VALUES(k,kind) ON CONFLICT DO NOTHING;
  ELSE DELETE FROM restrictions WHERE actor=k AND operation=kind; END IF;
  UPDATE sessions SET revoked=true WHERE user_id=k;
  res:='Permissions updated';
 WHEN op IN ('join','leave') AND r='Administrator' THEN
  org_id:=(b->>'company')::int;
  PERFORM ensure(EXISTS(SELECT FROM user_roles ur JOIN roles ro ON ur.role=ro.name WHERE ur.user_id=k AND ro.portal='business'),'Corporate identity required');
  IF op='join' THEN
   PERFORM ensure(kind IN ('Accountant','Finance Manager','Initiator','Approver','Auditor','Read-only'),'Invalid role');
   INSERT INTO organisation_users VALUES(org_id,k,kind);
  ELSE
   DELETE FROM organisation_users WHERE org=org_id AND user_id=k AND role<>'Owner';
   PERFORM ensure(FOUND,'Cannot remove this membership');
  END IF;
  UPDATE sessions SET revoked=true WHERE user_id=k;res:='Membership updated';
 WHEN op='trade' AND r IN ('Owner','Accountant','Initiator') THEN
  PERFORM ensure(kind IN ('Letter of credit','Bank guarantee') AND (b->>'expires')::date BETWEEN current_date+1 AND current_date+730,'Invalid trade terms');
  INSERT INTO trade_cases(org,maker,kind,amount,reference,expires) VALUES(o,u,kind,p,note,(b->>'expires')::date) RETURNING id INTO k;
  res:='Trade request #'||k;
 WHEN op='trade_review' AND r='Manager' THEN
  UPDATE trade_cases SET reviewer=u,reviewed_at=now(),status=decision WHERE id=k AND org IN (SELECT id FROM organisations WHERE branch=br)
    AND status='Pending' AND decision IN ('Approved','Rejected') AND expires>current_date RETURNING org INTO org_id;
  PERFORM ensure(FOUND,'Trade review unavailable');res:='Decision saved';
 WHEN op='quote' AND r IN ('Owner','Accountant','Initiator') THEN
  fx:=CASE kind WHEN 'USD' THEN 8400 WHEN 'EUR' THEN 9400 WHEN 'GBP' THEN 10800 END;
  PERFORM ensure(fx IS NOT NULL,'Invalid currency');
  INSERT INTO fx_quotes(org,currency,units,rate,paise,maker) VALUES(o,kind,p,fx,div(p::numeric*fx,100)::bigint,u) RETURNING id INTO k;
  res:='Quote #'||k||' valid for 15 minutes';
 WHEN op='book' AND r IN ('Owner','Approver','Finance Manager') THEN
  UPDATE fx_quotes SET accepted_by=u WHERE id=k AND org=o AND maker<>u AND accepted_by IS NULL AND created>now()-interval '15 minutes';
  PERFORM ensure(FOUND,'Expired, unavailable or self-approved quote');res:='Simulated quote accepted';
 WHEN op='key_revoke' AND r='Owner' THEN
  UPDATE api_keys SET revoked=true WHERE id=k AND org=o;PERFORM ensure(FOUND,'Key unavailable');res:='Key revoked';
 WHEN op='import' AND r IN ('Owner','Accountant','Finance Manager') THEN
  PERFORM ensure(jsonb_array_length(b->'lines') BETWEEN 1 AND 500,'Enter 1 to 500 lines');
  FOR line IN SELECT value FROM jsonb_array_elements(b->'lines') LOOP
   PERFORM ensure(length(trim(line->>'ref')) BETWEEN 2 AND 80,'Invalid statement reference');
   INSERT INTO statement_imports VALUES(o,line->>'ref',(line->>'amount')::bigint,u,now())
    ON CONFLICT(org,ref) DO UPDATE SET paise=excluded.paise, imported_by=u, at=now();
  END LOOP;
  res:='Statement compared';
 WHEN op='reassess' AND r='Manager' THEN
  PERFORM ensure(EXISTS(SELECT FROM requests WHERE id=k AND branch=br AND kind LIKE '%loan' AND state='Verified'),'Application unavailable');
  PERFORM assess_loan(k);res:='Affordability checked';
 ELSE RAISE EXCEPTION 'Permission denied';
 END CASE;
 INSERT INTO audit_logs(actor,branch,org,action,subject) VALUES(u,br,coalesce(o,org_id),op,concat_ws(' ',k,kind,decision,b->>'deny'));
 reply:=jsonb_build_object('message',res);
 UPDATE receipts SET response=reply WHERE actor=u AND key=idem;
 RETURN reply;
END $$;


CREATE OR REPLACE FUNCTION cycle_cards() RETURNS void LANGUAGE plpgsql AS $$
DECLARE c cards; part bills; unbilled bigint; charge bigint;
BEGIN
 FOR c IN SELECT * FROM cards WHERE kind='Credit card' AND EXISTS(SELECT FROM accounts WHERE accounts.id=cards.account AND accounts.status='Active') ORDER BY id FOR UPDATE SKIP LOCKED LOOP
  FOR part IN SELECT * FROM bills WHERE card=c.id AND due<current_date AND NOT assessed AND amount>received FOR UPDATE LOOP
   charge:=greatest(1,div((part.amount-part.received)::numeric*150,10000)::bigint);
   PERFORM card_post(NULL,c.id,'Finance charge',charge,'Overdue balance charge');
   UPDATE bills SET assessed=true WHERE card=c.id AND cutoff=part.cutoff;
  END LOOP;
  SELECT coalesce(sum(e.amount) FILTER (WHERE e.booked<date_trunc('month',current_date) OR e.amount<0),0)
   -coalesce((SELECT sum(amount-received) FROM bills WHERE card=c.id),0) INTO unbilled FROM card_events e WHERE e.card=c.id;
  IF unbilled>0 THEN
   INSERT INTO bills(card,cutoff,due,amount) VALUES(c.id,date_trunc('month',current_date)::date-1,date_trunc('month',current_date)::date+19,unbilled)
    ON CONFLICT DO NOTHING;
  END IF;
 END LOOP;
END $$;
