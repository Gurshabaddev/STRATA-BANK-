CREATE FUNCTION dashboard(u int,o int) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE r text; portal_name text; br int; admin boolean; staff boolean; ids int[]; result jsonb;
BEGIN
 SELECT ur.role,ro.portal,e.branch INTO r,portal_name,br FROM user_roles ur JOIN roles ro ON ro.name=ur.role LEFT JOIN employees e ON e.id=u WHERE ur.user_id=u;
 IF o IS NOT NULL THEN
  SELECT role INTO r FROM organisation_users WHERE user_id=u AND org=o;
  PERFORM ensure(r IS NOT NULL AND portal_name='business','Organisation access denied');
 END IF;
 admin:=r='Administrator'; staff:=portal_name='staff';
 SELECT array_agg(a.id) INTO ids FROM accounts a WHERE a.kind<>'Treasury' AND
 (admin OR (staff AND a.branch=br) OR may_use(u,o,a.id));
 result:=jsonb_build_object(
 'me',(SELECT jsonb_build_object('id',id,'login',login,'name',name,'email',email,'role',r,'portal',portal_name,'branch',br,'totp',totp IS NOT NULL) FROM users WHERE id=u),
 'rights',ARRAY(SELECT permission FROM role_permissions WHERE role=r),
 'organisations',ARRAY(SELECT jsonb_build_object('id',g.id,'name',g.name,'required',g.required,'role',m.role) FROM organisation_users m JOIN organisations g ON g.id=m.org WHERE m.user_id=u ORDER BY g.id),
 'branches',ARRAY(SELECT to_jsonb(x) FROM branches x WHERE NOT staff OR admin OR x.id=br ORDER BY x.id),
 'accounts',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('balance',balance(x.id)::text,'pay',may_use(u,o,x.id,true),
 'holder',coalesce((SELECT name FROM organisations WHERE id=x.org),(SELECT string_agg(us.name,' / ') FROM account_holders h JOIN users us ON us.id=h.customer WHERE h.account=x.id))) FROM accounts x WHERE x.id=ANY(ids) ORDER BY x.id),
 'entries',ARRAY(SELECT jsonb_build_object('account',e.account,'amount',e.paise::text,'ref',t.ref,'at',t.at,'rail',t.rail,'memo',t.memo,'reversal',t.reversal_of::text)
 FROM transactions t JOIN ledger_entries e ON e.tx=t.id WHERE e.account=ANY(ids) ORDER BY t.at DESC,t.id DESC LIMIT 5000),
 'beneficiaries',ARRAY(SELECT jsonb_build_object('id',x.id,'name',x.name,'number',a.number,'ready',x.ready_at) FROM beneficiaries x JOIN accounts a ON a.id=x.target WHERE (x.owner_id=u AND o IS NULL) OR x.org=o ORDER BY x.id),
 'orders',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('amount',x.amount::text,'recipient',ac.number,'votes',(SELECT count(*) FROM approvals WHERE order_id=x.id AND decision='Approve'),'voted',EXISTS(SELECT FROM approvals WHERE order_id=x.id AND actor=u))
 FROM orders x JOIN accounts ac ON ac.id=x.target WHERE admin OR (staff AND x.branch=br) OR x.org=o OR (x.maker=u AND o IS NULL AND NOT staff) ORDER BY x.id DESC),
 'templates',ARRAY(SELECT to_jsonb(x) FROM templates x WHERE x.org=o),
 'requests',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('document',doc.label) FROM requests x LEFT JOIN kyc_documents doc ON doc.request=x.id WHERE admin OR (staff AND x.branch=br) OR x.org=o OR (NOT staff AND o IS NULL AND x.customer=u) ORDER BY x.id DESC),
 'rates',ARRAY(SELECT to_jsonb(x) FROM interest_configurations x),
 'deposits',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('contribution',x.contribution::text,'maturity',x.start_date+make_interval(months=>x.months)) FROM deposits x WHERE x.account=ANY(ids)),
 'loans',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('amount',x.amount::text,'schedule',ARRAY(SELECT to_jsonb(i)||jsonb_build_object('principal',i.principal::text,'interest',i.interest::text) FROM instalments i WHERE i.loan=x.id ORDER BY n)) FROM loans x WHERE x.funding=ANY(ids)),
 'cards',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('spending_limit',x.spending_limit::text) FROM cards x WHERE x.account=ANY(ids)),
 'sessions',ARRAY(SELECT jsonb_build_object('id',s.id,'agent',d.agent,'at',d.at,'active',NOT s.revoked AND s.expires>now() AND s.last_seen>now()-make_interval(mins=>(SELECT idle_minutes FROM settings))) FROM sessions s JOIN device_history d ON d.session_id=s.id WHERE s.user_id=u ORDER BY d.at DESC LIMIT 20),
 'notices',ARRAY(SELECT to_jsonb(x) FROM notifications x WHERE x.recipient=u ORDER BY x.id DESC LIMIT 25));
 IF staff OR o IS NOT NULL THEN
 result:=result||jsonb_build_object('audit',ARRAY(SELECT to_jsonb(x) FROM audit_logs x WHERE admin OR (r='Manager' AND x.branch=br) OR (r='Employee' AND x.actor=u) OR x.org=o ORDER BY id DESC LIMIT 250)); END IF;
 IF staff THEN
 result:=result||jsonb_build_object(
 'directory',ARRAY(SELECT jsonb_build_object('id',x.id,'name',x.name,'login',x.login,'active',x.active,'branch',coalesce(c.branch,e.branch),'role',ur.role,'kyc',c.kyc,'accounts',ARRAY(SELECT a.number FROM account_holders h JOIN accounts a ON a.id=h.account WHERE h.customer=c.id AND a.id=ANY(ids))) FROM users x JOIN user_roles ur ON ur.user_id=x.id LEFT JOIN customers c ON c.id=x.id LEFT JOIN employees e ON e.id=x.id WHERE admin OR c.branch=br OR (r='Manager' AND e.branch=br) ORDER BY x.id),
 'alerts',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('ref',t.ref,'notes',ARRAY(SELECT note FROM fraud_cases WHERE alert=x.id ORDER BY id)) FROM fraud_alerts x JOIN transactions t ON t.id=x.tx WHERE (admin OR (r='Manager' AND x.branch=br)) ORDER BY x.id DESC));
 END IF;
 IF admin THEN
 result:=result||jsonb_build_object('settings',(SELECT to_jsonb(x) FROM settings x),'limits',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('daily',x.daily::text,'per_payment',x.per_payment::text) FROM transaction_limits x),
 'permissions',ARRAY(SELECT to_jsonb(x) FROM role_permissions x),'health',jsonb_build_object('database',current_database(),'backup',(SELECT max(at) FROM backup_status),'unbalanced',(SELECT count(*) FROM reconciliation WHERE net<>0 OR legs<>2)));
 END IF;
 RETURN result;
END $$;
