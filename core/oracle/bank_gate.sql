create or replace package bank_gate authid definer as
    function verifier(p_login varchar2) return varchar2;
    procedure session_info(p_token varchar2,p_status out varchar2);
    procedure begin_login(p_login varchar2,p_verified varchar2,p_ref varchar2,p_tag varchar2,p_status out varchar2);
    procedure begin_payment(p_token varchar2,p_source number,p_target number,p_amount number,
                            p_key varchar2,p_ref varchar2,p_tag varchar2,p_status out varchar2);
    procedure confirm_code(p_mode varchar2,p_ref varchar2,p_tag varchar2,p_token varchar2,p_step number,
                           p_renewal varchar2,p_device varchar2,p_status out varchar2);
    procedure renew(p_token varchar2,p_renewal varchar2,p_next varchar2,p_next_renewal varchar2,p_status out varchar2);
    procedure sign_out(p_token varchar2,p_status out varchar2);
    procedure change_password(p_token varchar2,p_verified varchar2,p_new varchar2,p_status out varchar2);
    procedure web_event(p_token varchar2,p_event varchar2,p_reason varchar2);
    procedure submit(p_token varchar2,p_key varchar2,p_op varchar2,p_subject number,
                     p_target number,p_amount number,p_result out number);
    procedure report(p_token varchar2,p_op varchar2,p_subject number,p_rows out sys_refcursor);
    procedure log_failure(p_token varchar2,p_op varchar2,p_subject number,p_outcome varchar2);
end bank_gate;
/
create or replace package body bank_gate as
    procedure record_event(p_id number,p_event varchar2,p_reason varchar2,p_subject number default 0) is
    begin
        insert into audit_logs(actor_id,operation,subject_id,outcome)
        values (nvl(p_id,0),p_event,nvl(p_subject,0),p_reason);
    end;

    procedure web_event(p_token varchar2,p_event varchar2,p_reason varchar2) is
        id_for_log number;
    begin
        if p_event is null or p_event not in ('HTTP','SESSION','PROFILE','LOGIN','TRANSFER_OTP','PASSWORD',
            'AUDIT','DEVICES','LOGIN_MFA','TRANSFER_MFA','BALANCE','RECEIPT','LOGOUT','REFRESH')
           or p_reason is null or p_reason not in ('OK','DENIED','INVALID','CSRF','UNAUTHENTICATED','FAILED','THROTTLED') then
            raise_application_error(-20001,'DENIED');
        end if;
        select max(actor_id) into id_for_log from security_users where session_hash=p_token;
        record_event(id_for_log,p_event,p_reason);
    end;

    function verifier(p_login varchar2) return varchar2 is
        encoded security_users.password_hash%type;
    begin
        select password_hash into encoded from security_users where login_name=p_login;
        return encoded;
    exception when no_data_found then return null;
    end;

    function active_role(p_actor number) return varchar2 is
        role_code role_grants.role_name%type;
    begin
        select r.role_name into role_code from role_grants r join actors a on a.actor_id=r.actor_id
         where r.actor_id=p_actor and a.enabled='Y' and r.role_name not in ('SYSTEM','GUEST');
        return role_code;
    exception when no_data_found then return null;
    end;

    -- Lock the user first in every path, then re-read the current session and scope.
    function current_actor(p_token varchar2) return number is
        u security_users%rowtype;
        who_id number;
    begin
        select actor_id into who_id from security_users where session_hash=p_token for update wait 15;
        select * into u from security_users where actor_id=who_id;
        if u.session_hash is null or u.session_hash<>p_token or u.idle_until is null or u.expires_at is null
           or u.idle_until<=systimestamp or u.expires_at<=systimestamp or active_role(who_id) is null then
            return null;
        end if;
        return who_id;
    exception when no_data_found then return null;
    end;

    procedure session_info(p_token varchar2,p_status out varchar2) is
        id_now number;
        login_id security_users.login_name%type;
    begin
        id_now := current_actor(p_token);
        if id_now is null then
            update security_users set session_hash=null,renewal_hash=null where session_hash=p_token returning actor_id into id_now;
            record_event(id_now,'SESSION','EXPIRED_OR_INVALID');
            p_status := null;
            return;
        end if;
        update security_users set idle_until=systimestamp+interval '15' minute
         where actor_id=id_now returning login_name into login_id;
        p_status := id_now||':'||login_id||':'||active_role(id_now);
    end;

    procedure fail_login(p_id number) is
        num_failed number;
    begin
        update security_users set failures=failures+1 where actor_id=p_id returning failures into num_failed;
        if num_failed>=5 then
            update security_users set locked_until=systimestamp+interval '10' minute,failures=0
             where actor_id=p_id;
            revoke_access(p_id,'TOO_MANY_FAILURES');
            record_event(p_id,'LOGIN','LOCKED');
        end if;
    end;

    function can_issue(p_id number,p_purpose varchar2) return boolean is
        recent number;
    begin
        select count(*) into recent from security_challenges
          where actor_id=p_id and purpose=p_purpose and issued_at>systimestamp-interval '15' second;
        return recent=0;
    end;

    procedure begin_login(p_login varchar2,p_verified varchar2,p_ref varchar2,p_tag varchar2,p_status out varchar2) is
        u security_users%rowtype;
        factor varchar2(12) := case when p_login='admin' then 'TOTP' else 'LOGIN' end;
    begin
        p_status := 'INVALID_LOGIN';
        begin
            select * into u from security_users where login_name=p_login for update wait 15;
        exception when no_data_found then
            record_event(0,'LOGIN','DENIED');
            return;
        end;
        if active_role(u.actor_id) is null or u.locked_until>systimestamp then
            record_event(u.actor_id,'LOGIN','DENIED');
        elsif p_verified is null or p_verified<>u.password_hash then
            fail_login(u.actor_id);
            record_event(u.actor_id,'LOGIN','DENIED');
        elsif not can_issue(u.actor_id,factor) then
            record_event(u.actor_id,'LOGIN','THROTTLED');
        else
            delete from security_challenges where actor_id=u.actor_id and purpose=factor;
            insert into security_challenges(actor_id,purpose,ref_hash,code_tag,expires_at)
            values (u.actor_id,factor,p_ref,p_tag,systimestamp+interval '3' minute);
            record_event(u.actor_id,'LOGIN','OTP_ISSUED');
            p_status := 'OK';
        end if;
    end;

    procedure begin_payment(p_token varchar2,p_source number,p_target number,p_amount number,
                            p_key varchar2,p_ref varchar2,p_tag varchar2,p_status out varchar2) is
        id_now number;
        eligible number;
    begin
        id_now := current_actor(p_token);
        p_status := 'DENIED';
        select count(*) into eligible
          from role_grants r join account_holders h on h.customer_id=r.customer_id
          join accounts a on a.account_id=h.account_id
          join accounts b on b.account_id=p_target
         where r.actor_id=id_now and r.role_name='CUSTOMER' and h.can_debit='Y' and a.account_id=p_source
           and a.kind='CUSTOMER' and b.kind='CUSTOMER' and a.state='ACTIVE' and b.state='ACTIVE';
        if eligible=1 and p_source<>p_target and p_amount>0 and p_amount<1e17 and p_amount=trunc(p_amount,2)
           and regexp_like(p_key,'^[A-Za-z0-9_.:-]{1,80}$','c') then
            if can_issue(id_now,'TRANSFER') then
                delete from security_challenges where actor_id=id_now and purpose='TRANSFER';
                insert into security_challenges(actor_id,purpose,ref_hash,code_tag,expires_at,session_hash,
                                                source_id,target_id,amount,request_key)
                values (id_now,'TRANSFER',p_ref,p_tag,systimestamp+interval '3' minute,p_token,
                        p_source,p_target,p_amount,p_key);
                p_status := 'OK';
            else
                p_status := 'THROTTLED';
            end if;
        end if;
        record_event(id_now,'TRANSFER_OTP',p_status,p_source);
    end;

    -- Return expected failures instead of raising: a wrong guess must commit its attempt counter.
    procedure confirm_code(p_mode varchar2,p_ref varchar2,p_tag varchar2,p_token varchar2,p_step number,
                           p_renewal varchar2,p_device varchar2,p_status out varchar2) is
        u security_users%rowtype;
        challenge security_challenges%rowtype;
        expected_id number;
        payment_id number;
        op varchar2(20);
    begin
        p_status := 'INVALID_CODE';
        op := case when p_mode='TRANSFER' then 'TRANSFER_MFA' else 'LOGIN_MFA' end;
        begin
            select actor_id into expected_id from security_challenges where ref_hash=p_ref and purpose=p_mode;
            select * into u from security_users where actor_id=expected_id for update wait 15;
            select * into challenge from security_challenges
             where ref_hash=p_ref and purpose=p_mode and actor_id=expected_id;
        exception when no_data_found then
            record_event(0,op,'INVALID_OR_USED');
            return;
        end;
        if p_token is null or length(p_token)<>64 or active_role(expected_id) is null or u.locked_until>systimestamp
           or (p_mode='TRANSFER' and (challenge.session_hash<>p_token or current_actor(p_token) is null)) then
            record_event(expected_id,op,'DENIED');
            return;
        end if;
        if challenge.expires_at<=systimestamp then
            delete from security_challenges where ref_hash=p_ref;
            record_event(expected_id,op,'EXPIRED');
            return;
        end if;
        if p_tag is null or p_tag<>challenge.code_tag or (p_mode='TOTP' and
           (p_step is null or p_step<=nvl(u.last_totp_step,-1) or
            abs(floor((cast(sys_extract_utc(systimestamp) as date)-date '1970-01-01')*2880)-p_step)>1)) then
            if challenge.tries>=2 then
                delete from security_challenges where ref_hash=p_ref;
                record_event(expected_id,op,'ATTEMPTS_EXHAUSTED');
            else
                update security_challenges set tries=tries+1 where ref_hash=p_ref;
                record_event(expected_id,op,'WRONG_CODE');
            end if;
            fail_login(expected_id);
            return;
        end if;
        delete from security_challenges where ref_hash=p_ref;
        if p_mode in ('LOGIN','TOTP') then
            delete from security_challenges where actor_id=expected_id;
            insert into device_history(actor_id,device_name) values(expected_id,p_device);
            update security_users set session_hash=p_token,renewal_hash=p_renewal,failures=0,locked_until=null,
                   last_totp_step=case when p_mode='TOTP' then p_step else last_totp_step end,
                   idle_until=systimestamp+interval '15' minute,expires_at=systimestamp+interval '8' hour
             where actor_id=expected_id;
            record_event(expected_id,op,'OK');
            p_status := 'OK';
        else
            -- Do not restore a used code when the ledger rejects an otherwise authenticated payment.
            record_event(expected_id,op,'OK',challenge.source_id);
            savepoint before_payment;
            begin
                bank_core.submit(expected_id,challenge.request_key,'TRANSFER',challenge.source_id,
                                 challenge.target_id,challenge.amount,payment_id);
                p_status := to_char(payment_id);
            exception when others then
                if sqlcode<>-20001 then raise; end if;
                p_status := regexp_substr(sqlerrm,'ORA-20001: ([A-Z_]+)',1,1,null,1);
                rollback to before_payment;
                bank_core.log_failure(expected_id,'TRANSFER',challenge.source_id,p_status);
            end;
        end if;
    end;

    -- Both old cookies are required and replaced. Renewal never extends the absolute deadline.
    procedure renew(p_token varchar2,p_renewal varchar2,p_next varchar2,p_next_renewal varchar2,p_status out varchar2) is
        id_now number;
    begin
        id_now := current_actor(p_token);
        p_status := 'DENIED';
        update security_users set session_hash=p_next,renewal_hash=p_next_renewal
         where actor_id=id_now and renewal_hash=p_renewal and length(p_next)=64 and length(p_next_renewal)=64;
        if sql%rowcount=1 then
            delete from security_challenges where actor_id=id_now and purpose='TRANSFER';
            p_status := 'OK';
        end if;
        record_event(id_now,'REFRESH',p_status);
    end;

    procedure sign_out(p_token varchar2,p_status out varchar2) is
        id_now number;
    begin
        id_now := current_actor(p_token);
        p_status := 'DENIED';
        if id_now is not null then
            revoke_access(id_now,'LOGOUT');
            p_status := 'OK';
        end if;
        record_event(id_now,'LOGOUT',p_status);
    end;

    procedure change_password(p_token varchar2,p_verified varchar2,p_new varchar2,p_status out varchar2) is
        id_now number;
        old_hash security_users.password_hash%type;
    begin
        id_now := current_actor(p_token);
        p_status := 'DENIED';
        if id_now is not null then
            select password_hash into old_hash from security_users where actor_id=id_now;
            if p_verified is null or old_hash<>p_verified then
                fail_login(id_now);
            elsif p_new is not null and p_new<>old_hash then
                update security_users set password_hash=p_new,failures=0 where actor_id=id_now;
                revoke_access(id_now,'PASSWORD_CHANGE');
                p_status := 'OK';
            end if;
        end if;
        record_event(id_now,'PASSWORD',p_status);
    end;

    procedure submit(p_token varchar2,p_key varchar2,p_op varchar2,p_subject number,
                     p_target number,p_amount number,p_result out number) is
        id_now number;
    begin
        id_now := current_actor(p_token);
        if id_now is null or p_op='TRANSFER' then raise_application_error(-20001,'DENIED'); end if;
        bank_core.submit(id_now,p_key,p_op,p_subject,p_target,p_amount,p_result);
    end;

    procedure report(p_token varchar2,p_op varchar2,p_subject number,p_rows out sys_refcursor) is
        id_now number;
    begin
        id_now := current_actor(p_token);
        if id_now is null then raise_application_error(-20001,'DENIED'); end if;
        if p_op='DEVICES' then
            open p_rows for select device_name,signed_at from device_history where actor_id=id_now
                order by entry_id desc fetch first 10 rows only;
            record_event(id_now,'DEVICES','OK');
        else
            bank_core.report(id_now,p_op,p_subject,p_rows);
        end if;
    end;

    procedure log_failure(p_token varchar2,p_op varchar2,p_subject number,p_outcome varchar2) is
        id_for_log number;
    begin
        select max(actor_id) into id_for_log from security_users where session_hash=p_token;
        if p_op='DEVICES' then
            record_event(id_for_log,'DEVICES','DENIED');
        else
            bank_core.log_failure(nvl(id_for_log,0),p_op,p_subject,p_outcome);
        end if;
    end;
end bank_gate;
/
