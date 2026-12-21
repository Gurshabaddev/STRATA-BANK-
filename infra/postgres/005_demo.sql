INSERT INTO branches(name,city,code) VALUES
 ('Bandra Kurla Complex','Mumbai','STRB0001001'),('Indiranagar','Bengaluru','STRB0001002'),('Connaught Place','New Delhi','STRB0001003'),('Anna Salai','Chennai','STRB0001004'),('Salt Lake','Kolkata','STRB0001005');
INSERT INTO accounts(number,kind) VALUES('000000000000','Treasury');
DO $$
DECLARE
 first_names text[]:=ARRAY['Ananya','Aarav','Diya','Rohan','Ishita','Aditya','Tanvi','Ayaan','Kavya','Arjun','Meera','Kabir'];
 surnames text[]:=ARRAY['Mehta','Rao','Bose','Singh','Kapoor','Nair','Iyer','Shah','Kulkarni','Das','Joshi','Patel','Menon','Ahuja','Bhat'];
 orgs text[]:=ARRAY['Meridian Textiles','Saffron Freight','Deccan Robotics','Orchid Foods','Malabar Paper','Marigold Solar','Horizon Farms','Pinebridge Motors','Kaveri Printing','Lotus Ceramics'];
 names text[]:=ARRAY['owner','finance','accountant','maker','approver','auditor','viewer'];
 ranks text[]:=ARRAY['Owner','Finance Manager','Accountant','Initiator','Approver','Auditor','Read-only'];
 u int; a int; d int; t int; org_id int; b int; c int; k int; r text; stamp timestamptz;
BEGIN
 FOR n IN 1..60 LOOP
  b:=(n-1)%5+1;
  INSERT INTO users(login,name,email) VALUES('customer'||n,first_names[1+(n-1)%12]||' '||surnames[1+((n-1)/12*3+n-1)%15],'customer'||n||'@strata.invalid') RETURNING id INTO u;
  INSERT INTO user_roles VALUES(u,'Customer'); INSERT INTO customers VALUES(u,b,'Verified');
  a:=open_account(u,NULL,b,'Savings');
  PERFORM post(NULL,1,a,15000000+n*75121,'Opening','Opening balance',NULL,NULL,now()-interval '7 months');
  FOR j IN 0..5 LOOP
   stamp:=now()-make_interval(months=>j);
   PERFORM post(NULL,1,a,8650000+n*1234,'NEFT','Meridian • salary',NULL,NULL,stamp-interval '18 days');
   PERFORM post(NULL,a,1,3250000,'IMPS','Monthly rent',NULL,NULL,stamp-interval '11 days');
   PERFORM post(NULL,a,1,235600+n*35,'UPI','Fresh Basket',NULL,NULL,stamp-interval '4 days');
   PERFORM post(NULL,a,1,68500+n*15,'UPI','Metro Travel',NULL,NULL,stamp-interval '1 day');
  END LOOP;
  INSERT INTO cards(account,kind,last4) VALUES(a,'Debit card',(4815+n)::text);
  IF n<=20 THEN
   r:=CASE WHEN n%2=1 THEN 'Fixed' ELSE 'Recurring' END;
   d:=open_account(u,NULL,b,r);
   INSERT INTO deposits(account,funding,contribution,bps,months) VALUES(d,a,500000,(SELECT bps FROM interest_configurations WHERE kind=r),12);
   PERFORM post(u,a,d,500000,r,'Deposit booking');
   PERFORM create_loan(a,10000000,1050,24);
   PERFORM post(NULL,1,a,10000000,'Loan','Personal loan disbursal');
  END IF;
 END LOOP;
 FOR n IN 1..15 LOOP
  a:=open_account(n,NULL,(n-1)%5+1,'Joint',n+5);
  PERFORM post(NULL,1,a,1240000,'Opening','Joint account');
 END LOOP;
 FOR n IN 1..60 LOOP
  FOR j IN 1..3 LOOP
   t:=(n+j-1)%60+1;
   INSERT INTO beneficiaries(owner_id,name,target,ready_at) SELECT n,x.name,h.account,now()-interval '1 day' FROM users x JOIN account_holders h ON h.customer=x.id JOIN accounts ac ON ac.id=h.account WHERE x.id=t AND ac.kind='Savings';
  END LOOP;
 END LOOP;
 FOR j IN 1..7 LOOP
  INSERT INTO users(login,name) VALUES(names[j],first_names[j+4]||' '||surnames[j+7]) RETURNING id INTO u;
  INSERT INTO user_roles VALUES(u,ranks[j]);
 END LOOP;
 FOR n IN 1..10 LOOP
  b:=(n-1)%5+1;
  INSERT INTO businesses(legal_name) VALUES(orgs[n]||' Private Limited') RETURNING id INTO c;
  INSERT INTO organisations(business,name,branch) VALUES(c,orgs[n],b) RETURNING id INTO org_id;
  IF n<=2 THEN INSERT INTO organisation_users SELECT org_id,user_id,role FROM user_roles WHERE user_id BETWEEN 61 AND 67;
  ELSE
   FOR j IN 1..3 LOOP
    INSERT INTO users(login,name) VALUES(names[j]||n,first_names[n]||' '||surnames[j+n]) RETURNING id INTO u;
    INSERT INTO user_roles VALUES(u,ranks[j]);INSERT INTO organisation_users VALUES(org_id,u,ranks[j]);
   END LOOP;
  END IF;
  a:=open_account(NULL,org_id,b,'Current');
  PERFORM post(NULL,1,a,825000000+n*950000,'Opening','Working capital',NULL,NULL,now()-interval '7 months');
  FOR j IN 0..5 LOOP
   stamp:=now()-make_interval(months=>j);
   PERFORM post(NULL,1,a,32500000,'NEFT','Invoice receipt '||n||j,NULL,NULL,stamp-interval '13 days');
   PERFORM post(NULL,a,1,18950000,'Vendor','Supplier invoice '||n||j,NULL,NULL,stamp-interval '7 days');
  END LOOP;
  FOR j IN 1..4 LOOP
   INSERT INTO beneficiaries(org,name,target,ready_at) SELECT org_id,x.name,h.account,now()-interval '1 day' FROM users x JOIN account_holders h ON h.customer=x.id JOIN accounts ac ON ac.id=h.account WHERE x.id=j AND ac.kind='Savings' RETURNING id INTO k;
  END LOOP;
  IF n<=2 THEN PERFORM submit_payment(63,org_id,jsonb_build_object('source',a,'amount','1250000','rail','Vendor','beneficiary',k,'memo','Logistics invoice')); END IF;
 END LOOP;
 FOR n IN 1..27 LOOP
  b:=CASE WHEN n<=25 THEN (n-1)%5+1 END;
  r:=CASE WHEN n<=20 THEN 'Employee' WHEN n<=25 THEN 'Manager' ELSE 'Administrator' END;
  INSERT INTO users(login,name) VALUES(CASE WHEN n<=20 THEN 'employee'||n WHEN n<=25 THEN 'manager'||b ELSE 'admin'||(n-25) END,first_names[1+n%12]||' '||surnames[1+n%15]) RETURNING id INTO u;
  INSERT INTO user_roles VALUES(u,r); INSERT INTO employees VALUES(u,b);
 END LOOP;
 FOR n IN 1..5 LOOP
  PERFORM intake(jsonb_build_object('name',first_names[n]||' Verma','email','visitor'||n||'@example.invalid','branch',n,'product','Savings'));
  INSERT INTO requests(customer,creator,branch,kind,state,details) SELECT n,n,n,'Personal loan','Verified',jsonb_build_object('amount','3500000','account',ac.id,'months',24) FROM accounts ac JOIN account_holders h ON h.account=ac.id WHERE h.customer=n AND ac.kind='Savings';
 END LOOP;
END $$;
UPDATE notifications SET delivered=true;
UPDATE accounts SET opened=current_date-interval '7 months';
