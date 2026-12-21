-- Servicing, risk and reporting. Amounts are integer paise.
ALTER TABLE instalments ADD COLUMN payment bigint UNIQUE REFERENCES transactions, ADD COLUMN paid_at timestamptz,
 ADD COLUMN last_attempt date, ADD COLUMN reason text;
CREATE INDEX due_instalments ON instalments(due,loan) WHERE payment IS NULL;
ALTER TABLE loans ADD COLUMN autopay boolean NOT NULL DEFAULT true, ADD COLUMN closed_at timestamptz;
ALTER TABLE cards ADD COLUMN credit_line bigint NOT NULL DEFAULT 10000000 CHECK(credit_line>0);
CREATE TABLE card_events(
 id bigserial PRIMARY KEY, card int NOT NULL REFERENCES cards, tx bigint UNIQUE NOT NULL REFERENCES transactions,
 event text NOT NULL CHECK(event IN ('Purchase','Repayment','Finance charge')), amount bigint NOT NULL CHECK(amount<>0),
 booked date NOT NULL DEFAULT current_date
);
CREATE INDEX card_activity ON card_events(card,booked);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON card_events FOR EACH STATEMENT EXECUTE FUNCTION immutable_record();
CREATE TABLE bills(card int REFERENCES cards, cutoff date, due date NOT NULL, amount bigint NOT NULL CHECK(amount>0), received bigint NOT NULL DEFAULT 0,
 assessed boolean NOT NULL DEFAULT false, PRIMARY KEY(card,cutoff), CHECK(received BETWEEN 0 AND amount));
CREATE TABLE risk_scores(tx bigint PRIMARY KEY REFERENCES transactions, points int NOT NULL, factors text[] NOT NULL);
CREATE TABLE assessments(request int PRIMARY KEY REFERENCES requests, income bigint NOT NULL CHECK(income>0), obligations bigint NOT NULL CHECK(obligations>=0),
 principal bigint NOT NULL, months int NOT NULL, rate int NOT NULL, decision text NOT NULL, evaluated timestamptz DEFAULT now());
CREATE TABLE worker_status(name text PRIMARY KEY,heartbeat timestamptz NOT NULL, processed bigint NOT NULL DEFAULT 0);
CREATE TABLE chart(code int PRIMARY KEY,label text NOT NULL, category text NOT NULL);
INSERT INTO chart VALUES(101,'Cash and clearing','Asset'),(110,'Loan principal receivable','Asset'),(112,'Credit card receivable','Asset'),
(201,'Demand deposits','Liability'),(202,'Term deposits','Liability'),(210,'Merchant clearing','Liability'),
(401,'Loan interest','Income'),(402,'Card charges','Income'),(501,'Deposit interest','Expense');
CREATE VIEW gl_lines AS
 SELECT e.tx,CASE WHEN a.kind='Loan' THEN 210 WHEN a.kind IN ('Fixed','Recurring') THEN 202 WHEN a.kind<>'Treasury' THEN 201
 WHEN t.rail IN ('Loan','Loan repayment') THEN 110 WHEN t.rail='Interest' THEN 501
 WHEN t.rail IN ('Credit purchase','Card repayment','Finance charge') THEN 112 ELSE 101 END code,
 e.paise-CASE WHEN a.kind='Treasury' THEN coalesce(i.interest,0) ELSE 0 END paise
 FROM ledger_entries e JOIN accounts a ON a.id=e.account JOIN transactions t ON t.id=e.tx LEFT JOIN instalments i ON i.payment=t.id
 WHERE NOT (t.rail='Finance charge' AND a.kind='Loan')
 UNION ALL SELECT payment,401,interest FROM instalments WHERE payment IS NOT NULL AND interest>0
 UNION ALL SELECT tx,402,amount FROM card_events WHERE event='Finance charge';
CREATE VIEW trial_balance AS SELECT c.*,coalesce(-sum(g.paise) FILTER(WHERE g.paise<0),0)::text debit,coalesce(sum(g.paise) FILTER(WHERE g.paise>0),0)::text credit
 FROM chart c LEFT JOIN gl_lines g ON g.code=c.code GROUP BY c.code;

CREATE FUNCTION risk_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r text[]:='{}'; recent bigint; points int:=0; br int;
BEGIN
 IF NEW.paise>=0 THEN RETURN NEW; END IF;
 SELECT branch INTO br FROM accounts WHERE id=NEW.account AND kind IN ('Current','Joint','Savings');
 IF br IS NULL THEN RETURN NEW; END IF;
 IF NEW.paise<=-20000000 THEN points:=points+60; r:=array_append(r,'Large debit'); END IF;
 SELECT count(*) INTO recent FROM ledger_entries e JOIN transactions t ON e.tx=t.id WHERE e.account=NEW.account AND e.paise<0 AND t.at>=now()-interval '10 minutes';
 IF recent>=5 THEN points:=points+65;r:=array_append(r,'Five or more debits in ten minutes'); END IF;
 IF -NEW.paise>balance(NEW.account)*4::numeric THEN points:=points+35;r:=array_append(r,'Over 80% of available funds'); END IF;
 IF EXISTS(SELECT FROM transactions t JOIN orders x ON x.id=t.order_id JOIN beneficiaries b ON b.target=x.target AND (b.org=x.org OR b.owner_id=x.maker)
  WHERE t.id=NEW.tx AND b.ready_at>now()-interval '24 hours') THEN points:=points+30;r:=array_append(r,'Recently activated payee'); END IF;
 INSERT INTO risk_scores VALUES(NEW.tx,least(points,100),r);
 IF points>=60 AND NEW.paise> -20000000 THEN
  INSERT INTO fraud_alerts(tx,branch,reason) VALUES(NEW.tx,br,array_to_string(r,', '));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER score_debit AFTER INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION risk_event();

CREATE FUNCTION settle_loan(u int,k int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE l loans; part instalments; reference text; tid bigint;
BEGIN
 SELECT * INTO l FROM loans WHERE id=k FOR UPDATE;
 SELECT * INTO part FROM instalments WHERE loan=k AND payment IS NULL ORDER BY n LIMIT 1 FOR UPDATE;
 PERFORM ensure(part.n IS NOT NULL,'Loan already settled');
 reference:=post(u,l.funding,(SELECT id FROM accounts WHERE kind='Treasury'),part.principal+part.interest,'Loan repayment','EMI '||part.n||' / loan '||k);
 SELECT id INTO tid FROM transactions WHERE ref=reference;
 UPDATE instalments SET payment=tid,paid_at=now(),last_attempt=current_date,reason=NULL WHERE loan=k AND n=part.n;
 IF part.n=l.months THEN UPDATE loans SET closed_at=now() WHERE id=k; END IF;
 RETURN reference;
END $$;

CREATE FUNCTION card_balance(k int) RETURNS bigint LANGUAGE sql STABLE AS $$
 SELECT coalesce(sum(amount),0)::bigint FROM card_events WHERE card=k
$$;
CREATE FUNCTION card_post(u int,k int,action text,p bigint,merchant text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE c cards; t int:=(SELECT id FROM accounts WHERE kind='Treasury'); sink int; reference text; debt bigint; rem bigint:=p; part bills; used bigint; portion bigint;
BEGIN
 SELECT * INTO c FROM cards WHERE id=k FOR UPDATE;
 PERFORM ensure(c.id IS NOT NULL AND p BETWEEN 1 AND 1000000000,'Invalid card amount');
 PERFORM 1 FROM accounts WHERE id=c.account AND status='Active' FOR UPDATE;
 PERFORM ensure(FOUND,'Account unavailable');
 debt:=card_balance(k);
 IF action='Repayment' THEN
  PERFORM ensure(c.kind='Credit card' AND p<=debt,'Amount exceeds card balance');
  reference:=post(u,c.account,t,p,'Card repayment','Card ending '||c.last4);
  FOR part IN SELECT * FROM bills WHERE card=k AND received<amount ORDER BY cutoff FOR UPDATE LOOP
   portion:=least(rem,part.amount-part.received);
   UPDATE bills SET received=received+portion WHERE card=k AND cutoff=part.cutoff;
   rem:=rem-portion;EXIT WHEN rem=0;
  END LOOP;
  p:=-p;
 ELSE
  IF action='Purchase' THEN
   SELECT coalesce(sum(amount),0) INTO used FROM card_events WHERE card=k AND event='Purchase' AND booked=current_date;
   PERFORM ensure(NOT c.blocked AND used+p<=c.spending_limit AND length(trim(merchant)) BETWEEN 2 AND 80,'Card blocked, invalid merchant or daily limit exceeded');
   PERFORM ensure(c.kind='Debit card' OR debt+p<=c.credit_line,'Insufficient card credit');
  ELSE PERFORM ensure(u IS NULL AND action='Finance charge','Invalid charge'); END IF;
  IF c.kind='Debit card' THEN
   reference:=post(u,c.account,t,p,'Debit purchase',merchant);
  ELSE
   INSERT INTO accounts(number,kind,branch) VALUES('MERCHANT-GL-'||c.account,'Loan',(SELECT branch FROM accounts WHERE id=c.account)) ON CONFLICT(number) DO NOTHING;
   SELECT id INTO sink FROM accounts WHERE number='MERCHANT-GL-'||c.account;
   reference:=post(u,t,sink,p,CASE WHEN action='Purchase' THEN 'Credit purchase' ELSE 'Finance charge' END,merchant);
  END IF;
 END IF;
 INSERT INTO card_events(card,tx,event,amount) SELECT k,id,action,p FROM transactions WHERE ref=reference;
 RETURN reference;
END $$;

CREATE FUNCTION cycle_cards() RETURNS void LANGUAGE plpgsql AS $$
DECLARE c cards; part bills; unbilled bigint; charge bigint;
BEGIN
 FOR c IN SELECT * FROM cards WHERE kind='Credit card' ORDER BY id FOR UPDATE SKIP LOCKED LOOP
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

CREATE FUNCTION account_close_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='Closed' THEN
  PERFORM ensure(NOT EXISTS(SELECT FROM cards WHERE account=NEW.id AND kind='Credit card' AND card_balance(id)>0),'Settle card balance first');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_debt BEFORE UPDATE OF status ON accounts FOR EACH ROW EXECUTE FUNCTION account_close_check();

ALTER FUNCTION run_jobs() RENAME TO run_base_jobs;
CREATE FUNCTION run_jobs() RETURNS int LANGUAGE plpgsql AS $$
DECLARE n int; l loans; seq int; failure text;
BEGIN
 n:=run_base_jobs();
 FOR l IN SELECT * FROM loans a WHERE a.autopay AND a.closed_at IS NULL AND EXISTS(SELECT FROM instalments WHERE loan=a.id AND due<=current_date AND payment IS NULL)
 ORDER BY a.id LIMIT 100 FOR UPDATE SKIP LOCKED LOOP
  SELECT i.n INTO seq FROM instalments i WHERE i.loan=l.id AND i.payment IS NULL ORDER BY i.n LIMIT 1;
  IF EXISTS(SELECT FROM instalments WHERE loan=l.id AND instalments.n=seq AND last_attempt=current_date) THEN CONTINUE; END IF;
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
