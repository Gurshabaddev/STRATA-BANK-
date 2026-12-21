-- A local delivery sink keeps fictional messages inside this database.
CREATE TABLE channel_preferences(
 recipient int PRIMARY KEY REFERENCES users,
 email boolean NOT NULL DEFAULT false, sms boolean NOT NULL DEFAULT false
);
CREATE TABLE simulated_messages(
 notification bigint REFERENCES notifications,
 recipient int NOT NULL REFERENCES users,
 channel text CHECK(channel IN ('Email','SMS')),
 body text NOT NULL, delivered_at timestamptz DEFAULT clock_timestamp(),
 PRIMARY KEY(notification,channel)
);
CREATE INDEX messages_for_recipient ON simulated_messages(recipient,notification DESC);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON simulated_messages FOR EACH STATEMENT EXECUTE FUNCTION immutable_record();

CREATE FUNCTION deliver_local() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.delivered AND NOT OLD.delivered THEN
  INSERT INTO simulated_messages(notification,recipient,channel,body)
   SELECT NEW.id,p.recipient,v.channel,CASE WHEN v.channel='SMS' THEN left(NEW.message,160) ELSE NEW.message END
   FROM channel_preferences p CROSS JOIN LATERAL (VALUES('Email',p.email),('SMS',p.sms)) v(channel,enabled)
   WHERE p.recipient=NEW.recipient AND v.enabled ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER local_delivery AFTER UPDATE OF delivered ON notifications FOR EACH ROW EXECUTE FUNCTION deliver_local();

ALTER FUNCTION dashboard(int,int) RENAME TO product_snapshot;
CREATE FUNCTION dashboard(u int,o int) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT product_snapshot(u,o)||jsonb_build_object(
  'preferences',coalesce((SELECT to_jsonb(p)-'recipient' FROM channel_preferences p WHERE p.recipient=u),'{"email":false,"sms":false}'::jsonb),
  'deliveries',ARRAY(SELECT to_jsonb(m)-'recipient' FROM simulated_messages m WHERE m.recipient=u ORDER BY notification DESC LIMIT 50))
$$;
ALTER FUNCTION bank_command(int,int,text,jsonb,uuid) RENAME TO operation_v3;
CREATE FUNCTION bank_command(u int,o int,op text,b jsonb,idem uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE result jsonb; stored receipts;
BEGIN
 IF op<>'alerts' THEN RETURN operation_v3(u,o,op,b,idem); END IF;
 PERFORM ensure(EXISTS(SELECT FROM users WHERE id=u AND active) AND (o IS NULL OR EXISTS(SELECT FROM organisation_users WHERE user_id=u AND org=o)),'Access denied');
 result:=jsonb_build_object('message','Local delivery preferences saved');
 INSERT INTO receipts(actor,key,payload,response) VALUES(u,idem,jsonb_build_array(o,op,b),result) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
  SELECT * INTO stored FROM receipts WHERE actor=u AND key=idem;
  PERFORM ensure(stored.payload=jsonb_build_array(o,op,b),'Idempotency conflict');
  RETURN stored.response;
 END IF;
 INSERT INTO channel_preferences VALUES(u,(b->>'email')::boolean,(b->>'sms')::boolean)
 ON CONFLICT(recipient) DO UPDATE SET email=excluded.email,sms=excluded.sms;
 INSERT INTO audit_logs(actor,org,action) VALUES(u,o,'Delivery preferences changed');
 RETURN result;
END $$;
