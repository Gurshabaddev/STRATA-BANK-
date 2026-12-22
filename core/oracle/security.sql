-- A single active session per simulator identity. No plaintext passwords, OTPs or cookies.
create table security_users (
    actor_id number(12) primary key references actors,
    login_name varchar2(32) not null unique,
    password_hash varchar2(255) not null,
    last_totp_step number(15),
    failures number(2) default 0 not null,
    locked_until timestamp with time zone,
    session_hash varchar2(64) unique,
    renewal_hash varchar2(64) unique,
    idle_until timestamp with time zone,
    expires_at timestamp with time zone,
    check (regexp_like(login_name,'^[a-z][a-z0-9_]{1,31}$','c')),
    check (length(password_hash)>80 and substr(password_hash,1,10)='$argon2id$')
);
create table device_history (
    entry_id number generated always as identity primary key,
    actor_id number(12) not null references actors,
    device_name varchar2(20) not null check (device_name in ('Chrome','Edge','Firefox','Safari','Other')),
    signed_at timestamp with time zone default systimestamp not null
);
create index recent_devices on device_history(actor_id,entry_id);
create or replace trigger device_immutable before update or delete on device_history
begin
    raise_application_error(-20005,'Sign-in history is immutable');
end;
/
create table security_challenges (
    actor_id number(12) references security_users,
    purpose varchar2(12) check (purpose in ('LOGIN','TOTP','TRANSFER')),
    ref_hash varchar2(64) not null unique,
    code_tag varchar2(64) not null,
    tries number(1) default 0 not null check (tries between 0 and 2),
    issued_at timestamp with time zone default systimestamp not null,
    expires_at timestamp with time zone not null,
    session_hash varchar2(64),
    source_id number(18),
    target_id number(18),
    amount number(19,2),
    request_key varchar2(80),
    primary key (actor_id,purpose),
    check (purpose in ('LOGIN','TOTP') or (session_hash is not null and source_id is not null
           and target_id is not null and amount>0 and request_key is not null))
);

create or replace procedure revoke_access(p_id number, p_reason varchar2) authid definer as
begin
    update security_users set session_hash=null,renewal_hash=null,idle_until=null,expires_at=null where actor_id=p_id;
    delete from security_challenges where actor_id=p_id;
    insert into audit_logs(actor_id,operation,subject_id,outcome) values (0,'REVOKE_ACCESS',p_id,p_reason);
end;
/
create or replace trigger revoke_on_role after insert or update or delete on role_grants for each row
begin
    if deleting or updating then revoke_access(:old.actor_id,'ROLE_CHANGE'); end if;
    if inserting or (updating and :new.actor_id<>:old.actor_id) then
        revoke_access(:new.actor_id,'ROLE_CHANGE');
    end if;
end;
/
create or replace trigger revoke_on_status after update of enabled on actors for each row
begin
    if :new.enabled<>:old.enabled then revoke_access(:new.actor_id,'STATUS_CHANGE'); end if;
end;
/
