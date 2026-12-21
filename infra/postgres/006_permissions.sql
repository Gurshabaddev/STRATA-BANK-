-- The application can only call the outer security-definer functions.
ALTER FUNCTION bank_command(int,int,text,jsonb,uuid) RENAME TO operation_v1;
ALTER FUNCTION dashboard(int,int) RENAME TO snapshot_v1;
REVOKE ALL ON FUNCTION operation_v1(int,int,text,jsonb,uuid), snapshot_v1(int,int) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='strata') THEN
  REVOKE ALL ON FUNCTION operation_v1(int,int,text,jsonb,uuid),snapshot_v1(int,int) FROM strata;
 END IF;
END $$;

CREATE FUNCTION dashboard(u int,o int) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE result jsonb:=snapshot_v1(u,o); members jsonb;
BEGIN
 IF result#>>'{me,role}'='Administrator' OR (o IS NOT NULL AND result#>>'{me,role}'='Owner') THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('user',m.user_id,'org',g.id,'company',g.name,'name',x.name,'role',m.role) ORDER BY g.id,m.user_id),'[]') INTO members
  FROM organisation_users m JOIN organisations g ON g.id=m.org JOIN users x ON x.id=m.user_id
  WHERE o IS NULL OR m.org=o;
  result:=result||jsonb_build_object('members',members);
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION bank_command(u int,o int,op text,b jsonb,idem uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE role_name text; target int; org_id int; new_role text; br int; old receipts; result jsonb; fp jsonb:=jsonb_build_array(o,op,b);
BEGIN
 IF op NOT IN ('assign','cancel','staff_role') THEN
  IF op='pay' AND o IS NOT NULL AND EXISTS(SELECT FROM organisation_users WHERE org=o AND user_id=u) THEN
   PERFORM ensure((SELECT count(*) FROM organisation_users m JOIN users x ON x.id=m.user_id WHERE m.org=o AND m.user_id<>u AND x.active AND m.role IN ('Finance Manager','Owner','Approver'))>=(SELECT required FROM organisations WHERE id=o),'Insufficient independent approvers for this policy');
  END IF;
  IF op='request' AND b->>'kind' LIKE '%loan' THEN
   PERFORM ensure((o IS NULL AND b->>'kind'='Personal loan') OR (o IS NOT NULL AND b->>'kind'='Business loan'),'Incorrect loan product');
  END IF;
  RETURN operation_v1(u,o,op,b,idem);
 END IF;
 SELECT ur.role INTO role_name FROM user_roles ur JOIN users usr ON usr.id=ur.user_id WHERE usr.id=u AND usr.active;
 PERFORM ensure(role_name IS NOT NULL,'Inactive user');
 INSERT INTO receipts(actor,key,payload) VALUES(u,idem,fp) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
  SELECT * INTO old FROM receipts WHERE actor=u AND key=idem;
  PERFORM ensure(old.payload=fp,'Idempotency conflict'); RETURN old.response;
 END IF;
 target:=(b->>'id')::int; new_role:=b->>'role';
 IF op='assign' THEN
  org_id:=(b->>'company')::int;
  PERFORM ensure((role_name='Administrator' AND o IS NULL) OR (o=org_id AND EXISTS(SELECT FROM organisation_users WHERE user_id=u AND org=o AND role='Owner')),'Organisation owner required');
  PERFORM ensure(target<>u AND new_role IN ('Finance Manager','Accountant','Initiator','Approver','Auditor','Read-only'),'Invalid assignment');
  UPDATE organisation_users SET role=new_role WHERE org=org_id AND user_id=target AND role<>'Owner';
  PERFORM ensure(FOUND,'Membership unavailable');
  UPDATE sessions SET revoked=true WHERE user_id=target;
 ELSIF op='staff_role' THEN
  br:=(b->>'branch')::int;
  PERFORM ensure(role_name='Administrator' AND o IS NULL AND target<>u AND new_role IN ('Employee','Manager') AND br IS NOT NULL,'Administrator required');
  UPDATE user_roles SET role=new_role WHERE user_id=target AND role IN ('Employee','Manager');
  PERFORM ensure(FOUND,'Staff member unavailable');
  UPDATE employees SET branch=br WHERE id=target;
  UPDATE sessions SET revoked=true WHERE user_id=target;
 ELSE
  PERFORM ensure(o IS NULL OR EXISTS(SELECT FROM organisation_users WHERE user_id=u AND org=o AND role IN ('Owner','Accountant','Initiator')),'Access denied');
  UPDATE orders SET state='Rejected',reason='Cancelled by maker' WHERE id=target AND maker=u AND org IS NOT DISTINCT FROM o AND state IN ('Scheduled','Pending');
  PERFORM ensure(FOUND,'Order cannot be cancelled');
  org_id:=o;
 END IF;
 INSERT INTO audit_logs(actor,branch,org,action,subject) VALUES(u,br,org_id,op,concat_ws(' ',target,new_role));
 result:=jsonb_build_object('message',CASE WHEN op='cancel' THEN 'Order cancelled' ELSE 'Role updated, existing sessions ended' END);
 UPDATE receipts SET response=result WHERE actor=u AND key=idem;
 RETURN result;
END $$;

-- Inform the requester about each change of review state.
CREATE FUNCTION notify_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.state<>OLD.state AND NEW.creator IS NOT NULL THEN
  INSERT INTO notifications(recipient,message) VALUES(NEW.creator,'Request #'||NEW.id||' • '||NEW.state);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER request_reviewed AFTER UPDATE OF state ON requests FOR EACH ROW EXECUTE FUNCTION notify_review();
