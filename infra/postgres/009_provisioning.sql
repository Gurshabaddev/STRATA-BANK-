CREATE TABLE documents(request int PRIMARY KEY REFERENCES requests, sealed text NOT NULL CHECK(length(sealed) BETWEEN 82 AND 160000));
CREATE TABLE document_reads(id bigserial PRIMARY KEY,request int NOT NULL REFERENCES documents,reader int NOT NULL REFERENCES employees, at timestamptz DEFAULT now());
CREATE TABLE recovery_codes(user_id int REFERENCES users, proof text PRIMARY KEY, created timestamptz DEFAULT now());
CREATE TABLE api_keys(id serial PRIMARY KEY, org int NOT NULL REFERENCES organisations, issuer int NOT NULL REFERENCES users, label text NOT NULL, proof text NOT NULL UNIQUE, expires timestamptz DEFAULT now()+interval '90 days', revoked boolean DEFAULT false);
CREATE TABLE restrictions(actor int REFERENCES users, operation text, PRIMARY KEY(actor,operation));
CREATE TABLE trade_cases(id serial PRIMARY KEY,org int REFERENCES organisations NOT NULL, maker int REFERENCES users, kind text NOT NULL,
 amount bigint NOT NULL CHECK(amount BETWEEN 1 AND 10000000000), reference text NOT NULL CHECK(length(reference) BETWEEN 3 AND 100), expires date NOT NULL, status text NOT NULL DEFAULT 'Pending',
 reviewer int REFERENCES employees, reviewed_at timestamptz);
CREATE TABLE fx_quotes(id serial PRIMARY KEY, org int REFERENCES organisations NOT NULL, currency text NOT NULL, units bigint NOT NULL CHECK(units BETWEEN 1 AND 10000000000),
 rate int NOT NULL, paise bigint NOT NULL, created timestamptz DEFAULT now(), accepted_by int REFERENCES users, maker int REFERENCES users NOT NULL);
CREATE TABLE statement_imports(org int REFERENCES organisations, ref text, paise bigint NOT NULL, imported_by int REFERENCES users, at timestamptz DEFAULT now(), PRIMARY KEY(org,ref));

CREATE FUNCTION assess_loan(k int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE x requests; money bigint; obligations bigint; p bigint; m int; r int; emi bigint;
BEGIN
 SELECT * INTO x FROM requests WHERE id=k;
 money:=(x.details->>'income')::bigint;
 obligations:=coalesce((x.details->>'obligations')::bigint,0);
 p:=coalesce((x.details->>'amount')::bigint,10000000);
 m:=coalesce((x.details->>'months')::int,24);
 PERFORM ensure(p BETWEEN 10000 AND 10000000000 AND m BETWEEN 1 AND 120 AND money BETWEEN 1 AND 999999999999 AND obligations BETWEEN 0 AND 999999999999,'Enter valid loan terms, monthly income and obligations');
 SELECT bps INTO r FROM interest_configurations WHERE kind=x.kind;
 emi:=CASE WHEN r=0 THEN ceil(p::numeric/m) ELSE ceil(p::numeric*r*power((120000+r)::numeric,m)/(120000*(power((120000+r)::numeric,m)-power(120000::numeric,m))))::bigint END;
 INSERT INTO assessments(request,income,obligations,principal,months,rate,decision) VALUES(k,money,obligations,p,m,r,
  CASE WHEN (emi+obligations)*2<=money AND NOT EXISTS(SELECT FROM loans l JOIN instalments i ON i.loan=l.id WHERE l.funding=(x.details->>'account')::int AND i.due<current_date AND i.payment IS NULL) THEN 'Eligible' ELSE 'Decline' END)
 ON CONFLICT(request) DO UPDATE SET decision=excluded.decision,rate=r,evaluated=now();
END $$;
CREATE FUNCTION score_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.kind IN ('Personal loan','Business loan') THEN PERFORM assess_loan(NEW.id); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER score_request AFTER INSERT ON requests FOR EACH ROW EXECUTE FUNCTION score_request();
UPDATE requests SET details=details||'{"income":"12500000","obligations":"1000000"}'::jsonb WHERE kind LIKE '%loan' AND state IN ('New','Verified') AND NOT details?'income';
SELECT assess_loan(id) FROM requests WHERE kind LIKE '%loan' AND state IN ('New','Verified');

CREATE OR REPLACE FUNCTION intake(b jsonb,employee int DEFAULT NULL) RETURNS int LANGUAGE plpgsql AS $$
DECLARE k int; br int:=(b->>'branch')::int; product text:=b->>'product';
BEGIN
 PERFORM ensure(product IN ('Savings','Current','Joint','Fixed','Recurring','Personal loan','Business loan','Credit card','Debit card','Contact','Complaint')
  AND length(trim(b->>'name')) BETWEEN 3 AND 90 AND (b->>'email') ~ '^[^@ ]{1,64}@[^@ ]{1,64}[.][a-zA-Z]{2,15}$'
  AND length(coalesce(b->>'message',''))<=500 AND EXISTS(SELECT FROM branches WHERE id=br),'Check the application fields');
 IF employee IS NOT NULL THEN
  PERFORM ensure(EXISTS(SELECT FROM employees e JOIN user_roles ur ON ur.user_id=e.id WHERE e.id=employee AND ur.role='Employee' AND e.branch=br),'Branch access denied');
 END IF;
 INSERT INTO requests(creator,branch,kind,details)
 VALUES(employee,br,product,jsonb_build_object('name',b->>'name','email',b->>'email','message',b->>'message','joint',b->>'joint','amount',b->>'amount','months',b->>'months','income',b->>'income','obligations',b->>'obligations','attachment',b ? 'sealed')) RETURNING id INTO k;
 IF product NOT IN ('Contact','Complaint') THEN
 INSERT INTO kyc_documents(request,label) VALUES(k,'Synthetic identity record • APP-'||k);
 END IF;
 IF b ? 'sealed' THEN
  INSERT INTO documents(request,sealed) VALUES(k,b->>'sealed');
 END IF;
 INSERT INTO audit_logs(actor,branch,action,subject) VALUES(employee,br,'Application',k::text);
 RETURN k;
END $$;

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
 IF action='Reject' THEN UPDATE requests SET state='Rejected',reviewer=u WHERE id=x.id; RETURN result||'Rejected'; END IF;
 IF x.kind LIKE '%loan' THEN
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



CREATE FUNCTION read_evidence(u int,k int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE result text; br int;
BEGIN
 SELECT d.sealed,x.branch INTO result,br FROM documents d JOIN requests x ON x.id=d.request JOIN employees e ON e.branch=x.branch WHERE e.id=u AND d.request=k;
 PERFORM ensure(result IS NOT NULL,'Document access denied');
 INSERT INTO document_reads(request,reader) VALUES(k,u);
 INSERT INTO audit_logs(actor,branch,action,subject) VALUES(u,br,'Opened evidence',k::text);
 RETURN result;
END $$;
CREATE FUNCTION provision(u int,b jsonb,ph text,pinh text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE job text:=b->>'role'; company int:=(b->>'company')::int; br int:=(b->>'branch')::int; k int; legal int; who text:=b->>'login';
BEGIN
 PERFORM ensure(EXISTS(SELECT FROM users a JOIN user_roles r ON r.user_id=a.id WHERE a.id=u AND active AND role='Administrator')
 AND NOT EXISTS(SELECT FROM restrictions WHERE actor=u AND operation='provision'),'Administrator required');
 PERFORM ensure(who~'^[a-z][a-z0-9_]{3,35}$' AND length(trim(b->>'name')) BETWEEN 2 AND 80 AND ph LIKE '$argon2id$%' AND pinh LIKE '$argon2id$%','Invalid user information');
 INSERT INTO users(login,name,password_hash,pin_hash) VALUES(who,b->>'name',ph,pinh) RETURNING id INTO k;
 INSERT INTO user_roles VALUES(k,job);
 IF job IN ('Employee','Manager') THEN
  PERFORM ensure(br IS NOT NULL,'Choose a branch');
  INSERT INTO employees VALUES(k,br);
 ELSE
  PERFORM ensure(EXISTS(SELECT FROM roles WHERE name=job AND portal='business'),'Invalid corporate role');
  IF job='Owner' AND company IS NULL THEN
   PERFORM ensure(length(trim(b->>'legal')) BETWEEN 3 AND 90,'Enter a legal name');
   INSERT INTO businesses(legal_name) VALUES(b->>'legal') RETURNING id INTO legal;
   INSERT INTO organisations(business,name,branch) VALUES(legal,b->>'legal',br) RETURNING id INTO company;
   PERFORM open_account(NULL,company,br,'Current');
  END IF;
  INSERT INTO organisation_users VALUES(company,k,job);
 END IF;
 INSERT INTO audit_logs(actor,branch,org,action,subject) VALUES(u,br,company,'Provisioned '||job,who);
 RETURN 'Account created for '||who;
END $$;

CREATE FUNCTION read_feed(token_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE m api_keys;
BEGIN
 SELECT k.* INTO m FROM api_keys k JOIN users a ON a.id=k.issuer JOIN organisation_users g ON g.user_id=k.issuer AND g.org=k.org
 WHERE k.proof=token_hash AND NOT k.revoked AND k.expires>now() AND a.active AND g.role='Owner' AND NOT EXISTS(SELECT FROM restrictions WHERE actor=k.issuer AND operation='api_key');
 PERFORM ensure(m.id IS NOT NULL,'Key unavailable');
 INSERT INTO audit_logs(actor,org,action,subject) VALUES(m.issuer,m.org,'API balance read',m.id::text);
 RETURN jsonb_build_object('organisation',m.org,'accounts',ARRAY(SELECT jsonb_build_object('number',number,'balance',balance(id)::text,'status',status) FROM accounts WHERE org=m.org));
END $$;

CREATE FUNCTION issue_key(u int,o int,label_text text,token_hash text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM ensure(length(trim(label_text)) BETWEEN 2 AND 50 AND EXISTS(SELECT FROM organisation_users WHERE user_id=u AND org=o AND role='Owner') AND NOT EXISTS(SELECT FROM restrictions WHERE actor=u AND operation='api_key'),'Owner required');
 INSERT INTO api_keys(org,issuer,label,proof) VALUES(o,u,label_text,token_hash);
 INSERT INTO audit_logs(actor,org,action,subject) VALUES(u,o,'API key issued',label_text);
END $$;
