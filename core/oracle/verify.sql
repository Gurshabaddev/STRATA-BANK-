whenever oserror exit failure rollback
whenever sqlerror exit failure rollback
set serveroutput on sqlblanklines on
alter session set container=XEPDB1;
alter session set current_schema=strata_owner;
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
    select sum(case kind when 'VAULT' then balance else -balance end) into net from accounts;
    if net<>0 then raise_application_error(-20015,'Trial balance mismatch'); end if;
    dbms_output.put_line('Trial difference INR 0.00. All accounts reconciled. Immutability checks passed.');
end;
/
exit success
