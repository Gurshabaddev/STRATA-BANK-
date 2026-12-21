CREATE TABLE branches(id serial PRIMARY KEY, name text UNIQUE NOT NULL, city text NOT NULL, code text UNIQUE NOT NULL);
CREATE TABLE roles(name text PRIMARY KEY, portal text NOT NULL);
INSERT INTO roles VALUES ('Customer','personal'),('Employee','staff'),('Manager','staff'),('Administrator','staff'),
 ('Owner','business'),('Finance Manager','business'),('Accountant','business'),('Initiator','business'),('Approver','business'),('Auditor','business'),('Read-only','business');
CREATE TABLE permissions(name text PRIMARY KEY);
INSERT INTO permissions VALUES ('make'),('check'),('policy'),('counter'),('review'),('control'),('personal');
CREATE TABLE role_permissions(role text REFERENCES roles, permission text REFERENCES permissions, PRIMARY KEY(role,permission));
INSERT INTO role_permissions VALUES ('Customer','personal'),('Owner','make'),('Owner','check'),('Owner','policy'),('Finance Manager','check'),('Accountant','make'),('Initiator','make'),('Approver','check'),('Employee','counter'),('Manager','review'),('Administrator','control');
CREATE TABLE users(id serial PRIMARY KEY, login text UNIQUE NOT NULL, name text NOT NULL, email text, password_hash text, pin_hash text,
 totp text, active boolean NOT NULL DEFAULT true, failures int NOT NULL DEFAULT 0, locked_until timestamptz, created_at timestamptz DEFAULT now());
CREATE TABLE user_roles(user_id int PRIMARY KEY REFERENCES users, role text NOT NULL REFERENCES roles);
CREATE TABLE customers(id int PRIMARY KEY REFERENCES users, branch int NOT NULL REFERENCES branches, kyc text NOT NULL DEFAULT 'Pending');
CREATE TABLE employees(id int PRIMARY KEY REFERENCES users, branch int REFERENCES branches);
CREATE TABLE businesses(id serial PRIMARY KEY, legal_name text UNIQUE NOT NULL);
CREATE TABLE organisations(id serial PRIMARY KEY, business int REFERENCES businesses NOT NULL, name text NOT NULL, branch int NOT NULL REFERENCES branches,
 required int NOT NULL DEFAULT 1 CHECK(required BETWEEN 1 AND 3));
CREATE TABLE organisation_users(org int REFERENCES organisations, user_id int REFERENCES users, role text REFERENCES roles NOT NULL,PRIMARY KEY(org,user_id));
CREATE TABLE accounts(id serial PRIMARY KEY, number text UNIQUE NOT NULL, kind text NOT NULL CHECK(kind IN ('Savings','Current','Joint','Treasury','Fixed','Recurring','Loan')),
 branch int REFERENCES branches, org int REFERENCES organisations, status text NOT NULL DEFAULT 'Active' CHECK(status IN ('Active','Frozen','Closed')), opened date DEFAULT current_date);
CREATE UNIQUE INDEX one_treasury ON accounts(kind) WHERE kind='Treasury';
CREATE TABLE account_holders(account int REFERENCES accounts, customer int REFERENCES customers, can_pay boolean NOT NULL DEFAULT true, PRIMARY KEY(account,customer));
CREATE INDEX holders_by_customer ON account_holders(customer);
CREATE TABLE nominees(id serial PRIMARY KEY, account int REFERENCES accounts NOT NULL, name text NOT NULL, relation text NOT NULL);
CREATE TABLE beneficiaries(id serial PRIMARY KEY, owner_id int REFERENCES users, org int REFERENCES organisations, name text NOT NULL CHECK(length(name) BETWEEN 2 AND 70), target int REFERENCES accounts NOT NULL,
 ready_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes', CHECK(num_nonnulls(owner_id,org)=1), UNIQUE NULLS NOT DISTINCT(owner_id,org,target));
CREATE TABLE transaction_limits(kind text PRIMARY KEY, per_payment bigint NOT NULL CHECK(per_payment>0), daily bigint NOT NULL CHECK(daily>=per_payment));
INSERT INTO transaction_limits VALUES ('personal',50000000,100000000),('business',500000000,2000000000),('counter',100000000,200000000);
CREATE TABLE interest_configurations(kind text PRIMARY KEY, bps int NOT NULL CHECK(bps BETWEEN 0 AND 5000));
INSERT INTO interest_configurations VALUES ('Fixed',710),('Recurring',675),('Personal loan',1050),('Business loan',1150);
CREATE TABLE settings(id int PRIMARY KEY CHECK(id=1), alerts boolean DEFAULT true NOT NULL, idle_minutes int DEFAULT 20 NOT NULL CHECK(idle_minutes BETWEEN 5 AND 60));
INSERT INTO settings(id) VALUES (1);
CREATE TABLE orders(id serial PRIMARY KEY, maker int NOT NULL REFERENCES users, org int REFERENCES organisations, branch int REFERENCES branches,
 source int NOT NULL REFERENCES accounts, target int NOT NULL REFERENCES accounts, amount bigint NOT NULL CHECK(amount>0 AND amount<=1000000000000),
 rail text NOT NULL, memo text NOT NULL CHECK(length(memo)<=140), due date NOT NULL DEFAULT current_date, required int NOT NULL DEFAULT 0,
 state text NOT NULL CHECK(state IN ('Pending','Scheduled','Posted','Failed','Rejected')), reason text, created_at timestamptz NOT NULL DEFAULT now(), CHECK(source<>target));
CREATE TABLE approvals(order_id int REFERENCES orders, actor int REFERENCES users, decision text NOT NULL CHECK(decision IN ('Approve','Reject')), at timestamptz DEFAULT now(), PRIMARY KEY(order_id,actor));
CREATE TABLE transactions(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, ref text UNIQUE NOT NULL DEFAULT 'ST'||upper(replace(gen_random_uuid()::text,'-','')),
 order_id int UNIQUE REFERENCES orders, actor int REFERENCES users, rail text NOT NULL, memo text NOT NULL, reversal_of bigint UNIQUE REFERENCES transactions, at timestamptz NOT NULL DEFAULT now());
CREATE TABLE ledger_entries(tx bigint REFERENCES transactions, account int REFERENCES accounts, paise bigint NOT NULL CHECK(paise<>0), PRIMARY KEY(tx,account));
CREATE INDEX history ON ledger_entries(account,tx DESC);
CREATE INDEX txn_date ON transactions(at);
CREATE INDEX payments_due ON orders(due) WHERE state='Scheduled';
CREATE INDEX branch_accounts ON accounts(branch);
CREATE INDEX org_accounts ON accounts(org);
CREATE TABLE requests(id serial PRIMARY KEY, creator int REFERENCES users, customer int REFERENCES customers, org int REFERENCES organisations, branch int NOT NULL REFERENCES branches,
 kind text NOT NULL, details jsonb NOT NULL, state text NOT NULL DEFAULT 'New', reviewer int REFERENCES users, created_at timestamptz DEFAULT now());
CREATE TABLE kyc_documents(id serial PRIMARY KEY, request int UNIQUE NOT NULL REFERENCES requests, label text NOT NULL, verified_by int REFERENCES employees, verified_at timestamptz);
CREATE TABLE deposits(account int PRIMARY KEY REFERENCES accounts, funding int NOT NULL REFERENCES accounts, contribution bigint NOT NULL CHECK(contribution>0), bps int NOT NULL, months int NOT NULL CHECK(months BETWEEN 1 AND 120), start_date date DEFAULT current_date, paid int NOT NULL DEFAULT 1, settled boolean DEFAULT false);
CREATE TABLE loans(id serial PRIMARY KEY, funding int NOT NULL REFERENCES accounts, amount bigint NOT NULL CHECK(amount>0), bps int NOT NULL, months int NOT NULL CHECK(months BETWEEN 1 AND 120), start_date date DEFAULT current_date);
CREATE TABLE instalments(loan int REFERENCES loans, n int, due date NOT NULL, principal bigint NOT NULL, interest bigint NOT NULL, PRIMARY KEY(loan,n));
CREATE TABLE cards(id serial PRIMARY KEY, account int REFERENCES accounts NOT NULL, kind text NOT NULL, last4 text NOT NULL, blocked boolean NOT NULL DEFAULT false, spending_limit bigint NOT NULL DEFAULT 5000000 CHECK(spending_limit>=0));
CREATE TABLE templates(id serial PRIMARY KEY, org int REFERENCES organisations NOT NULL, name text NOT NULL, items jsonb NOT NULL, UNIQUE(org,name));
CREATE TABLE notifications(id bigserial PRIMARY KEY, recipient int NOT NULL REFERENCES users, message text NOT NULL, at timestamptz NOT NULL DEFAULT now(), delivered boolean NOT NULL DEFAULT false);
CREATE TABLE fraud_alerts(id serial PRIMARY KEY, tx bigint REFERENCES transactions, branch int NOT NULL REFERENCES branches, reason text NOT NULL, state text NOT NULL DEFAULT 'Open');
CREATE TABLE fraud_cases(id serial PRIMARY KEY, alert int REFERENCES fraud_alerts NOT NULL, investigator int REFERENCES employees NOT NULL, note text NOT NULL, at timestamptz DEFAULT now());
CREATE TABLE audit_logs(id bigserial PRIMARY KEY, actor int REFERENCES users, branch int REFERENCES branches, org int REFERENCES organisations, action text NOT NULL, subject text, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX audit_scope ON audit_logs(branch,id DESC);
CREATE TABLE sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id int REFERENCES users NOT NULL, refresh_hash text NOT NULL UNIQUE,
 expires timestamptz NOT NULL DEFAULT now()+interval '8 hours', last_seen timestamptz NOT NULL DEFAULT now(), revoked boolean NOT NULL DEFAULT false);
CREATE TABLE device_history(id serial PRIMARY KEY, user_id int REFERENCES users NOT NULL, session_id uuid REFERENCES sessions UNIQUE, agent text NOT NULL, at timestamptz DEFAULT now());
CREATE TABLE receipts(actor int REFERENCES users, key uuid, payload jsonb NOT NULL, response jsonb, PRIMARY KEY(actor,key));
CREATE TABLE backup_status(at timestamptz DEFAULT now(), filename text NOT NULL);

CREATE FUNCTION immutable_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Immutable banking history'; END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['transactions','ledger_entries','audit_logs','approvals','fraud_cases'] LOOP
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION immutable_record()',t);
 END LOOP;
END $$;
CREATE FUNCTION balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k bigint;
BEGIN
 IF TG_TABLE_NAME='transactions' THEN k:=NEW.id; ELSE k:=NEW.tx; END IF;
 IF (SELECT count(*)<>2 OR sum(paise)<>0 FROM ledger_entries WHERE tx=k)
 OR EXISTS(SELECT 1 FROM transactions t WHERE t.id=k AND t.reversal_of IS NOT NULL AND
 EXISTS(SELECT account,paise FROM ledger_entries WHERE tx=k EXCEPT SELECT account,-paise FROM ledger_entries WHERE tx=t.reversal_of))
 THEN RAISE EXCEPTION 'Invalid double entry'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_balanced AFTER INSERT ON transactions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION balanced();
CREATE CONSTRAINT TRIGGER entries_balanced AFTER INSERT ON ledger_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION balanced();
CREATE FUNCTION balance(a int) RETURNS bigint LANGUAGE sql STABLE AS $$
 SELECT coalesce(sum(paise),0)::bigint FROM ledger_entries WHERE account=a
$$;
CREATE VIEW reconciliation AS SELECT t.id,t.ref, count(e.account) legs,coalesce(sum(e.paise),0) net FROM transactions t LEFT JOIN ledger_entries e ON e.tx=t.id GROUP BY t.id;
CREATE FUNCTION ensure(ok boolean,reason text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION USING MESSAGE=reason,ERRCODE='P0001'; END IF; END $$;
CREATE FUNCTION interest(p bigint,r int,m int) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
 SELECT div(p::numeric*r*m,120000)::bigint
$$;
CREATE FUNCTION may_use(u int,o int,a int,pay boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM accounts ac WHERE ac.id=a AND ac.kind<>'Treasury' AND
 ((o IS NULL AND ac.org IS NULL AND EXISTS(SELECT FROM account_holders h WHERE h.account=a AND h.customer=u AND (NOT pay OR h.can_pay)))
 OR (o IS NOT NULL AND ac.org=o AND EXISTS(SELECT FROM organisation_users m WHERE m.user_id=u AND m.org=o AND (NOT pay OR m.role IN ('Owner','Initiator','Accountant'))))))
$$;
