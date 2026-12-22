-- Fresh disposable XEPDB1 only. No drop or replace of an existing bank.
whenever oserror exit failure rollback
whenever sqlerror exit failure rollback
set echo off verify off feedback on sqlblanklines on
alter session set container = XEPDB1;
create user strata_owner no authentication default tablespace users quota 100M on users;
create user strata_app identified by "&app_password.";
undefine app_password
grant create session to strata_app;
alter session set current_schema = strata_owner;

@@schema.sql
@@bank_core.sql
@@fixtures.sql
@@security.sql
@@bank_gate.sql

select name, type, line, position, text from all_errors
 where owner = 'STRATA_OWNER' and attribute = 'ERROR' order by name, sequence;
declare
    n number;
begin
    select count(*) into n from all_objects
     where owner = 'STRATA_OWNER' and status = 'INVALID';
    if n <> 0 then raise_application_error(-20002, 'Invalid schema objects'); end if;
end;
/
grant execute on strata_owner.bank_gate to strata_app;
commit;
prompt STRATA BANK SIMULATION - Oracle schema ready
exit success
