-- Installed only in an isolated regression database. Never granted to the HTTP service.
whenever sqlerror exit failure rollback
set verify off echo off
alter session set container=XEPDB1;
create user strata_regression identified by "&test_password.";
undefine test_password
grant create session to strata_regression;
grant execute on strata_owner.bank_core to strata_regression;
grant select on strata_owner.security_users to strata_regression;
grant select on strata_owner.security_challenges to strata_regression;
grant update (idle_until,expires_at,locked_until,failures,session_hash,renewal_hash) on strata_owner.security_users to strata_regression;
grant update (expires_at,issued_at) on strata_owner.security_challenges to strata_regression;
grant delete on strata_owner.security_challenges to strata_regression;
grant update (enabled) on strata_owner.actors to strata_regression;
grant select on strata_owner.actors to strata_regression;
grant select on strata_owner.role_grants to strata_regression;
grant update (role_name) on strata_owner.role_grants to strata_regression;
grant select on strata_owner.audit_logs to strata_regression;
exit success
