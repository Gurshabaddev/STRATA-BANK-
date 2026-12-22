whenever oserror exit failure rollback
whenever sqlerror exit failure rollback
set sqlblanklines on
alter session set container=XEPDB1;
alter session set current_schema=strata_owner;
set serveroutput on
declare
    n number;
    mismatch number;
    net number;
begin
    -- Statement triggers must protect even a privileged maintenance connection.
    begin
        update journals set amount=amount where 1=0;
        raise_application_error(-20010,'Ledger updates allowed');
    exception when others then if sqlcode<>-20003 then raise; end if;
    end;
    begin
        delete from journals where 1=0;
        raise_application_error(-20010,'Ledger deletes allowed');
    exception when others then if sqlcode<>-20003 then raise; end if;
    end;
    begin
        delete from audit_logs where 1=0;
        raise_application_error(-20010,'Audit deletes allowed');
    exception when others then if sqlcode<>-20004 then raise; end if;
    end;
    begin
        update audit_logs set outcome='OK' where 1=0;
        raise_application_error(-20010,'Audit updates allowed');
    exception when others then if sqlcode<>-20004 then raise; end if;
    end;
    select count(*) into n from journals;
    if n=0 then raise_application_error(-20011,'Missing journals'); end if;
    dbms_output.put_line('Committed journals: '||n);
    select count(*) into mismatch from (
        select journal_id from ledger_entries group by journal_id
        having count(*)<>2 or sum(case leg when 'D' then amount else -amount end)<>0
    );
    if mismatch<>0 then raise_application_error(-20012,'Bad ledger legs'); end if;
    select count(*) into mismatch from accounts a where a.balance < 0 or
        a.balance <> (select nvl(sum(m.balance_delta),0) from movements m where m.account_id=a.account_id);
    if mismatch<>0 then raise_application_error(-20013,'Balance drift'); end if;
    select count(*) into mismatch from transaction_requests where result_id is null;
    if mismatch<>0 then raise_application_error(-20014,'Partial request'); end if;
    select count(*) into mismatch from journals j
     where not exists (select 1 from transaction_requests t where t.actor_id=j.actor_id
                        and t.request_key=j.request_key and t.result_id=j.journal_id)
        or not exists (select 1 from audit_logs e where e.actor_id=j.actor_id
                        and e.result_id=j.journal_id and e.outcome='OK'
                        and e.operation=case when j.operation='REVERSAL' then 'APPROVE_REVERSAL' else j.operation end);
    if mismatch<>0 then raise_application_error(-20016,'Journal missing request or audit'); end if;
    select count(*) into mismatch from journals r join journals j on r.reversal_of=j.journal_id
     left join approvals a on a.journal_id=j.journal_id
     where r.amount<>j.amount or r.debit_id<>j.credit_id or r.credit_id<>j.debit_id
        or a.checker_id is null or a.checker_id<>r.actor_id or a.maker_id=r.actor_id;
    if mismatch<>0 then raise_application_error(-20017,'Incorrect reversal'); end if;
    select sum(case kind when 'VAULT' then balance else -balance end) into net from accounts;
    if net<>0 then raise_application_error(-20015,'Trial balance mismatch'); end if;
    dbms_output.put_line('Trial difference INR 0.00. All accounts reconciled. Immutability checks passed.');
end;
/
-- Fault injection in the throwaway database. A balanced trial alone cannot prove individual balances.
declare
    rows_out sys_refcursor;
    account_no number;
    stored number;
    rebuilt number;
    mismatches number := 0;
    net number;
begin
    savepoint clean_balances;
    update accounts set balance=balance+0.01
     where account_id in (select min(account_id) from accounts group by kind);
    select sum(case kind when 'VAULT' then balance else -balance end) into net from accounts;
    if net<>0 then raise_application_error(-20018,'Expected a balanced trial'); end if;
    bank_core.report(20,'RECONCILE',0,rows_out);
    loop
        fetch rows_out into account_no,stored,rebuilt;
        exit when rows_out%notfound;
        if stored-rebuilt<>0.01 then raise_application_error(-20019,'Incorrect drift amount'); end if;
        mismatches := mismatches+1;
    end loop;
    close rows_out;
    rollback to clean_balances;
    if mismatches<>2 then raise_application_error(-20020,'Missed balance drift'); end if;
    dbms_output.put_line('Reconciliation identified both one-paisa errors. Test changes rolled back.');
end;
/
prompt STRATA MODULE 1 VERIFIED
declare
    n number;
    logins number;
begin
    select count(*) into n from dba_tab_privs
        where grantee='STRATA_APP' and owner='STRATA_OWNER'
        and (table_name<>'BANK_GATE' or privilege<>'EXECUTE');
    if n<>0 then raise_application_error(-20030,'Runtime has additional grants'); end if;
    select count(*) into n from security_users
        where password_hash not like '$argon2id$%' or (session_hash is not null
            and (length(session_hash)<>64 or renewal_hash is null or length(renewal_hash)<>64));
    if n<>0 then raise_application_error(-20031,'Unexpected credential format'); end if;
    select count(*) into logins from audit_logs where operation='LOGIN_MFA' and outcome='OK';
    select count(*) into n from device_history;
    if n=0 or n<>logins then raise_application_error(-20032,'Sign-in audit mismatch'); end if;
    begin
        delete from device_history where 1=0;
        raise_application_error(-20033,'Sign-in history deletion permitted');
    exception when others then if sqlcode<>-20005 then raise; end if;
    end;
    dbms_output.put_line('MFA logins matched immutable sign-in records: ' || logins);
end;
/
prompt STRATA MODULE 2 VERIFIED
exit success
