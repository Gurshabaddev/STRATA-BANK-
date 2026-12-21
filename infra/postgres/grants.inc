REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION product_snapshot(int,int),operation_v3(int,int,text,jsonb,uuid),operation_v2(int,int,text,jsonb,uuid),run_base_jobs() FROM strata;
-- Deferred journal checks may execute at commit after the command's
-- restricted owner context has ended. Keep the underlying tables private.
ALTER FUNCTION balanced() SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp;
GRANT SELECT,INSERT,DELETE ON recovery_codes TO strata;
GRANT USAGE ON SCHEMA public TO strata;
GRANT SELECT ON users,roles,user_roles,employees,sessions,device_history,branches,settings,notifications TO strata;
GRANT INSERT,UPDATE ON sessions TO strata;
GRANT INSERT ON device_history,audit_logs TO strata;
GRANT UPDATE(failures,locked_until,password_hash,pin_hash,totp,active) ON users TO strata;
GRANT UPDATE(delivered) ON notifications TO strata;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO strata;
DO $$ DECLARE f regprocedure;
BEGIN
 FOR f IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('dashboard','intake','run_jobs','bank_command','read_page','issue_key','read_feed','provision','read_evidence') LOOP
 EXECUTE format('ALTER FUNCTION %s SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp',f);
 EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO strata',f);
 END LOOP;
END $$;
GRANT SELECT(id,branch,kyc) ON customers TO strata;

GRANT SELECT(name,heartbeat) ON worker_status TO strata;
