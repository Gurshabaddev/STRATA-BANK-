-- Fictional module 1 principals. No credentials or real customer identifiers.
insert into branches values (1,'Training North');
insert into branches values (2,'Training South');
insert into customers values (101,1,'Demo A');
insert into customers values (102,1,'Demo B');
insert into customers values (103,2,'Demo C');
insert into accounts(branch_id, kind) values (1,'VAULT');
insert into accounts(branch_id, kind) values (2,'VAULT');

declare
    procedure principal(id number, role_code varchar2, br number default null, customer number default null) is
    begin
        insert into actors(actor_id) values (id);
        insert into role_grants values (id,role_code,br,customer);
    end;
begin
    principal(1,'CUSTOMER',null,101);
    principal(2,'CUSTOMER',null,102);
    principal(3,'CUSTOMER',null,103);
    principal(10,'TELLER',1);
    principal(11,'MANAGER',1);
    principal(12,'MANAGER',1);
    principal(13,'TELLER',2);
    principal(14,'MANAGER',2);
    principal(20,'AUDITOR');
    principal(21,'ADMIN');
    principal(30,'INITIATOR');
    principal(31,'ACCOUNTANT');
    principal(32,'APPROVER');
    principal(33,'FINANCE_MANAGER');
    principal(34,'OWNER');
    principal(35,'READ_ONLY');
    principal(36,'SYSTEM');
    principal(37,'GUEST');
    principal(38,'TELLER',1);
    update actors set enabled='N' where actor_id=38;
    insert into actors(actor_id) values (39);
end;
/
-- Internal simulation policy only. No external payment rails in this module.
insert into transaction_limits values ('TRANSFER',100000,200000);
insert into transaction_limits values ('DEPOSIT',500000,1000000);
insert into transaction_limits values ('WITHDRAW',500000,1000000);
-- Two existing, approved training customers for authenticated transfer tests.
declare
    alice number;
    bob number;
    receipt number;
begin
    bank_core.submit(10,'training-account-a','OPEN',101,null,null,alice);
    bank_core.submit(10,'training-account-b','OPEN',102,null,null,bob);
    bank_core.submit(10,'training-cash','DEPOSIT',alice,null,10000,receipt);
    if alice<>1002 or bob<>1003 then raise_application_error(-20022,'Unexpected training account IDs'); end if;
end;
/
commit;
