create table branches (
    branch_id number(12) primary key,
    label varchar2(80) not null unique
);
create table customers (
    customer_id number(12) primary key,
    branch_id number(12) not null references branches,
    label varchar2(80) not null
);
create table actors (
    actor_id number(12) primary key,
    enabled char(1) default 'Y' not null check (enabled in ('Y','N'))
);
-- Each simulation principal has one role and scope. No role is supplied by the caller.
create table role_grants (
    actor_id number(12) primary key references actors,
    role_name varchar2(25) not null,
    branch_id number(12) references branches,
    customer_id number(12) references customers,
    check ((role_name = 'CUSTOMER' and customer_id is not null and branch_id is null)
        or (role_name in ('TELLER','MANAGER') and branch_id is not null and customer_id is null)
        or (role_name in ('ADMIN','AUDITOR','INITIATOR','ACCOUNTANT','APPROVER','FINANCE_MANAGER',
                          'OWNER','READ_ONLY','SYSTEM','GUEST') and customer_id is null and branch_id is null))
);

create table accounts (
    account_id number(18) generated always as identity (start with 1000) primary key,
    branch_id number(12) not null references branches,
    kind varchar2(12) not null check (kind in ('CUSTOMER','VAULT')),
    state varchar2(10) default 'ACTIVE' not null check (state in ('ACTIVE','FROZEN')),
    balance number(19,2) default 0 not null check (balance >= 0)
);
create unique index one_vault_per_branch on accounts (case when kind='VAULT' then branch_id end);
create table account_holders (
    account_id number(18) references accounts,
    customer_id number(12) references customers,
    can_debit char(1) default 'Y' not null check (can_debit in ('Y','N')),
    primary key (account_id, customer_id)
);

create table transaction_limits (
    operation varchar2(20) primary key check (operation in ('DEPOSIT','WITHDRAW','TRANSFER')),
    per_transaction number(19,2) not null check (per_transaction > 0),
    per_day number(19,2) not null,
    check (per_day >= per_transaction)
);

-- Store the exact typed request fields so a replay cannot change anything, even the destination.
create table transaction_requests (
    actor_id number(12) references actors,
    request_key varchar2(80) not null,
    operation varchar2(24) not null,
    subject_id number(19) not null,
    target_id number(19),
    amount number(19,2),
    result_id number(18),
    primary key (actor_id, request_key)
);

-- One indivisible posting. Both legs always use the same positive amount.
create table journals (
    journal_id number(18) generated always as identity primary key,
    actor_id number(12) not null,
    request_key varchar2(80) not null,
    operation varchar2(20) not null check (operation in ('TRANSFER','DEPOSIT','WITHDRAW','REVERSAL')),
    debit_id number(18) not null references accounts,
    credit_id number(18) not null references accounts,
    amount number(19,2) not null check (amount > 0),
    posted_at timestamp with time zone default systimestamp not null,
    reversal_of number(18) unique references journals,
    unique (actor_id, request_key),
    foreign key (actor_id, request_key) references transaction_requests,
    check (debit_id <> credit_id),
    check ((operation='REVERSAL' and reversal_of is not null and reversal_of <> journal_id)
        or (operation<>'REVERSAL' and reversal_of is null))
);
create index debit_day on journals (debit_id, operation, posted_at);
create index credit_day on journals (credit_id, operation, posted_at);

create view ledger_entries as
    select journal_id, debit_id account_id, 'D' leg, amount, posted_at, operation from journals
    union all
    select journal_id, credit_id, 'C', amount, posted_at, operation from journals;
create view movements as
    select e.journal_id, e.account_id, e.operation, e.posted_at,
           case when (a.kind='VAULT' and e.leg='D') or (a.kind='CUSTOMER' and e.leg='C')
                then e.amount else -e.amount end balance_delta
      from ledger_entries e join accounts a on a.account_id=e.account_id;
-- A journal ID is the permanent receipt reference. No second copy of the amount.
create view receipts as
    select journal_id, operation, debit_id, credit_id, amount, reversal_of, posted_at from journals;

create table approvals (
    journal_id number(18) primary key references journals,
    maker_id number(12) not null references actors,
    checker_id number(12) references actors,
    requested_at timestamp with time zone default systimestamp not null,
    approved_at timestamp with time zone,
    check (maker_id <> checker_id),
    check ((checker_id is null and approved_at is null) or (checker_id is not null and approved_at is not null))
);
-- Unknown or disabled actors must also be auditable. No dependency on a rolled-back request.
create table audit_logs (
    event_id number generated always as identity primary key,
    actor_id number(19) not null,
    operation varchar2(24) not null,
    subject_id number(19) not null,
    outcome varchar2(40) not null,
    result_id number(18),
    occurred_at timestamp with time zone default systimestamp not null
);

create or replace trigger journal_immutable before update or delete on journals
begin
    raise_application_error(-20003,'Journal is immutable');
end;
/
create or replace trigger audit_immutable before update or delete on audit_logs
begin
    raise_application_error(-20004,'Audit is immutable');
end;
/
