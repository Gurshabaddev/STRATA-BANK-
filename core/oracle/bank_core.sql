create or replace package bank_core authid definer as
    procedure submit(p_actor number, p_key varchar2, p_op varchar2, p_subject number,
                     p_target number, p_amount number, p_result out number);
    procedure report(p_actor number, p_op varchar2, p_subject number, p_rows out sys_refcursor);
    procedure log_failure(p_actor number, p_op varchar2, p_subject number, p_outcome varchar2);
end bank_core;
/
create or replace package body bank_core as
    procedure demand(p_ok boolean, p_code varchar2 default 'DENIED') is
    begin
        if p_ok is null or not p_ok then
            raise_application_error(-20001, p_code);
        end if;
    end;

    function principal(p_actor number) return role_grants%rowtype is
        g role_grants%rowtype;
    begin
        select r.* into g from role_grants r join actors a on r.actor_id=a.actor_id
         where a.actor_id=p_actor and a.enabled='Y';
        return g;
    exception when no_data_found then
        raise_application_error(-20001, 'DENIED');
    end;

    procedure audit_event(p_actor number, p_op varchar2, p_subject number,
                          p_outcome varchar2, p_result number default null) is
    begin
        insert into audit_logs(actor_id,operation,subject_id,outcome,result_id)
        values (p_actor,p_op,p_subject,p_outcome,p_result);
    end;

    procedure log_failure(p_actor number, p_op varchar2, p_subject number, p_outcome varchar2) is
    begin
        demand(p_outcome not in ('OK','REPLAY') and regexp_like(p_outcome,'^[A-Z_]{1,40}$','c'));
        demand(p_op in ('OPEN','FREEZE','ACTIVATE','DEPOSIT','WITHDRAW','TRANSFER',
                        'REQUEST_REVERSAL','APPROVE_REVERSAL','BALANCE','HISTORY','RECEIPT',
                        'TRIAL','RECONCILE','AUDIT'));
        audit_event(p_actor,p_op,p_subject,p_outcome);
    end;

    function account_for(p_id number) return accounts%rowtype is
        a accounts%rowtype;
    begin
        select * into a from accounts where account_id=p_id;
        return a;
    exception when no_data_found then
        raise_application_error(-20001, 'UNKNOWN_ACCOUNT');
    end;

    function journal_for(p_id number) return journals%rowtype is
        j journals%rowtype;
    begin
        select * into j from journals where journal_id=p_id;
        return j;
    exception when no_data_found then
        raise_application_error(-20001, 'UNKNOWN_JOURNAL');
    end;

    function holder(p_customer number, p_account number, p_debit char default 'N') return boolean is
        n number;
    begin
        select count(*) into n from account_holders
         where customer_id=p_customer and account_id=p_account and (p_debit='N' or can_debit='Y');
        return n=1;
    end;

    function can_read(g role_grants%rowtype, a accounts%rowtype) return boolean is
    begin
        if g.role_name='CUSTOMER' then
            return holder(g.customer_id,a.account_id);
        elsif g.role_name in ('TELLER','MANAGER') then
            return g.branch_id=a.branch_id;
        end if;
        return g.role_name in ('AUDITOR','ADMIN');
    end;

    -- Check current role and scope even when returning a previously committed receipt.
    procedure authorize(g role_grants%rowtype, p_op varchar2, p_subject number) is
        a accounts%rowtype;
        j journals%rowtype;
        n number;
    begin
        case
        when p_op='OPEN' then
            demand(g.role_name='TELLER');
            select count(*) into n from customers where customer_id=p_subject and branch_id=g.branch_id;
            demand(n=1);
        when p_op in ('FREEZE','ACTIVATE','DEPOSIT','WITHDRAW') then
            if p_op in ('FREEZE','ACTIVATE') then
                demand(g.role_name='MANAGER');
            else
                demand(g.role_name='TELLER');
            end if;
            a := account_for(p_subject);
            demand(a.kind='CUSTOMER' and a.branch_id=g.branch_id);
        when p_op='TRANSFER' then
            demand(g.role_name='CUSTOMER' and holder(g.customer_id,p_subject,'Y'));
        when p_op in ('REQUEST_REVERSAL','APPROVE_REVERSAL') then
            demand(g.role_name='MANAGER' or (g.role_name='TELLER' and p_op='REQUEST_REVERSAL'));
            j := journal_for(p_subject);
            demand(j.reversal_of is null,'INVALID_REVERSAL');
            a := account_for(case when j.operation='DEPOSIT' then j.credit_id else j.debit_id end);
            demand(a.branch_id=g.branch_id);
        else
            demand(false);
        end case;
    end;

    procedure lock_account(p_id number) is
        locked_id number;
    begin
        select account_id into locked_id from accounts where account_id=p_id for update wait 15;
    exception when no_data_found then
        raise_application_error(-20001, 'UNKNOWN_ACCOUNT');
    end;

    -- This account is already locked. Reversals never restore consumed daily capacity.
    procedure enforce_limit(p_op varchar2, p_account number, p_amount number,
                            p_time timestamp with time zone) is
        rule transaction_limits%rowtype;
        spent number;
        day_start timestamp with time zone;
    begin
        select * into rule from transaction_limits where operation=p_op;
        day_start := from_tz(cast(trunc(cast(p_time at time zone 'Asia/Kolkata' as timestamp))
                              as timestamp),'Asia/Kolkata');
        select nvl(sum(amount),0) into spent from journals
         where operation=p_op and posted_at >= day_start and posted_at < day_start + interval '1' day
           and ((p_op='DEPOSIT' and credit_id=p_account) or (p_op<>'DEPOSIT' and debit_id=p_account));
        demand(p_amount<=rule.per_transaction and spent+p_amount<=rule.per_day,'LIMIT_EXCEEDED');
    end;

    -- Private primitive, no generic posting grant. Never commit between the two accounts.
    procedure post_pair(g role_grants%rowtype, p_key varchar2, p_op varchar2,
                        p_dr number, p_cr number, p_amount number, p_original number,
                        p_result out number) is
        dr accounts%rowtype;
        cr accounts%rowtype;
        booked timestamp with time zone;
    begin
        demand(p_dr<>p_cr,'SAME_ACCOUNT');
        lock_account(least(p_dr,p_cr));
        lock_account(greatest(p_dr,p_cr));
        dr := account_for(p_dr);
        cr := account_for(p_cr);
        booked := systimestamp;
        demand(dr.state='ACTIVE' and cr.state='ACTIVE','FROZEN');
        if p_op='TRANSFER' then
            demand(dr.kind='CUSTOMER' and cr.kind='CUSTOMER' and holder(g.customer_id,p_dr,'Y'));
        elsif p_op in ('DEPOSIT','WITHDRAW') then
            demand(dr.branch_id=g.branch_id and cr.branch_id=g.branch_id);
            demand((p_op='DEPOSIT' and dr.kind='VAULT' and cr.kind='CUSTOMER')
                or (p_op='WITHDRAW' and dr.kind='CUSTOMER' and cr.kind='VAULT'));
        end if;
        if p_op<>'REVERSAL' then
            enforce_limit(p_op,case when p_op='DEPOSIT' then p_cr else p_dr end,p_amount,booked);
        end if;
        dr.balance := dr.balance + case when dr.kind='VAULT' then p_amount else -p_amount end;
        cr.balance := cr.balance + case when cr.kind='VAULT' then -p_amount else p_amount end;
        demand(dr.balance>=0 and cr.balance>=0,'INSUFFICIENT');
        insert into journals(actor_id,request_key,operation,debit_id,credit_id,amount,reversal_of,posted_at)
        values (g.actor_id,p_key,p_op,p_dr,p_cr,p_amount,p_original,booked)
        returning journal_id into p_result;
        update accounts set balance=dr.balance where account_id=p_dr;
        update accounts set balance=cr.balance where account_id=p_cr;
    end;

    procedure reverse_entry(g role_grants%rowtype, p_key varchar2, p_journal number,
                            p_result out number) is
        j journals%rowtype;
        reviewer approvals%rowtype;
    begin
        j := journal_for(p_journal);
        begin
            select * into reviewer from approvals where journal_id=p_journal for update wait 15;
        exception when no_data_found then
            raise_application_error(-20001,'NO_REQUEST');
        end;
        demand(reviewer.checker_id is null,'ALREADY_REVERSED');
        demand(reviewer.maker_id<>g.actor_id and j.actor_id<>g.actor_id,'SELF_APPROVAL');
        post_pair(g,p_key,'REVERSAL',j.credit_id,j.debit_id,j.amount,p_journal,p_result);
        update approvals set checker_id=g.actor_id, approved_at=systimestamp where journal_id=p_journal;
    end;

    procedure submit(p_actor number, p_key varchar2, p_op varchar2, p_subject number,
                     p_target number, p_amount number, p_result out number) is
        g role_grants%rowtype;
        prior_request transaction_requests%rowtype;
        vault number;
    begin
        g := principal(p_actor);
        demand(regexp_like(p_key,'^[A-Za-z0-9_.:-]{1,80}$','c'),'INVALID_KEY');
        demand(p_subject>0 and p_subject=trunc(p_subject),'INVALID_SUBJECT');
        if p_op in ('TRANSFER','DEPOSIT','WITHDRAW') then
            demand(p_amount>0 and p_amount<1e17 and p_amount=trunc(p_amount,2),'INVALID_AMOUNT');
        else
            demand(p_amount is null,'INVALID_AMOUNT');
        end if;
        demand((p_op='TRANSFER' and p_target>0 and p_target=trunc(p_target))
            or (p_op<>'TRANSFER' and p_target is null),'INVALID_TARGET');
        authorize(g,p_op,p_subject);
        -- A competing insert waits for commit. If its predecessor rolls back, it becomes the owner.
        begin
            insert into transaction_requests(actor_id,request_key,operation,subject_id,target_id,amount)
            values (p_actor,p_key,p_op,p_subject,p_target,p_amount);
        exception when dup_val_on_index then
            select * into prior_request from transaction_requests where actor_id=p_actor and request_key=p_key;
            demand(prior_request.operation=p_op and prior_request.subject_id=p_subject
               and nvl(prior_request.target_id,0)=nvl(p_target,0)
               and nvl(prior_request.amount,0)=nvl(p_amount,0)
               and prior_request.result_id is not null,'KEY_CONFLICT');
            p_result := prior_request.result_id;
            audit_event(p_actor,p_op,p_subject,'REPLAY',p_result);
            return;
        end;

        case
        when p_op='OPEN' then
            insert into accounts(branch_id,kind) values (g.branch_id,'CUSTOMER')
            returning account_id into p_result;
            insert into account_holders(account_id,customer_id) values (p_result,p_subject);
        when p_op in ('FREEZE','ACTIVATE') then
            lock_account(p_subject);
            update accounts set state=case when p_op='FREEZE' then 'FROZEN' else 'ACTIVE' end
             where account_id=p_subject;
            p_result := p_subject;
        when p_op in ('DEPOSIT','WITHDRAW') then
            select account_id into vault from accounts where branch_id=g.branch_id and kind='VAULT';
            if p_op='DEPOSIT' then
                post_pair(g,p_key,p_op,vault,p_subject,p_amount,null,p_result);
            else
                post_pair(g,p_key,p_op,p_subject,vault,p_amount,null,p_result);
            end if;
        when p_op='TRANSFER' then
            post_pair(g,p_key,p_op,p_subject,p_target,p_amount,null,p_result);
        when p_op='REQUEST_REVERSAL' then
            begin
                insert into approvals(journal_id,maker_id) values (p_subject,p_actor);
            exception when dup_val_on_index then
                raise_application_error(-20001,'ALREADY_REQUESTED');
            end;
            p_result := p_subject;
        when p_op='APPROVE_REVERSAL' then
            reverse_entry(g,p_key,p_subject,p_result);
        else
            demand(false);
        end case;
        update transaction_requests set result_id=p_result where actor_id=p_actor and request_key=p_key;
        audit_event(p_actor,p_op,p_subject,'OK',p_result);
    end;

    procedure report(p_actor number, p_op varchar2, p_subject number, p_rows out sys_refcursor) is
        g role_grants%rowtype;
        a accounts%rowtype;
        j journals%rowtype;
    begin
        g := principal(p_actor);
        case
        when p_op in ('BALANCE','HISTORY') then
            a := account_for(p_subject);
            demand(can_read(g,a));
            if p_op='BALANCE' then
                open p_rows for select balance from accounts where account_id=p_subject;
            else
                open p_rows for
                    select journal_id,operation,balance_delta,posted_at from movements
                     where account_id=p_subject order by posted_at,journal_id;
            end if;
        when p_op='RECEIPT' then
            j := journal_for(p_subject);
            demand(can_read(g,account_for(j.debit_id)) or can_read(g,account_for(j.credit_id)));
            open p_rows for
                select journal_id,operation,debit_id,credit_id,amount,reversal_of,posted_at
                  from receipts where journal_id=p_subject;
        when p_op='TRIAL' then
            demand(g.role_name in ('AUDITOR','ADMIN'));
            open p_rows for
                select account_id,kind,balance from accounts order by account_id;
        when p_op='RECONCILE' then
            demand(g.role_name in ('AUDITOR','ADMIN'));
            -- One consistent snapshot. Rebuild every balance, including zero-entry accounts.
            open p_rows for
                select a.account_id,a.balance,nvl(sum(m.balance_delta),0)
                  from accounts a left join movements m on a.account_id=m.account_id
                 group by a.account_id,a.balance
                having a.balance<>nvl(sum(m.balance_delta),0)
                 order by a.account_id;
        when p_op='AUDIT' then
            demand(g.role_name in ('AUDITOR','ADMIN'));
            open p_rows for
                select actor_id,operation,subject_id,outcome,result_id,occurred_at from audit_logs
                 order by event_id;
        else
            demand(false);
        end case;
        audit_event(p_actor,p_op,p_subject,'OK');
    end;
end bank_core;
/
