CREATE OR REPLACE FUNCTION snapshot_v1(u int,o int) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE r text; portal_name text; br int; admin boolean; staff boolean; ids int[]; result jsonb;
BEGIN
 SELECT ur.role,ro.portal,e.branch INTO r,portal_name,br FROM user_roles ur JOIN roles ro ON ro.name=ur.role LEFT JOIN employees e ON e.id=u WHERE ur.user_id=u;
 IF o IS NOT NULL THEN
  SELECT role INTO r FROM organisation_users WHERE user_id=u AND org=o;
  PERFORM ensure(r IS NOT NULL AND portal_name='business','Organisation access denied');
 END IF;
 admin:=r='Administrator'; staff:=portal_name='staff';
 SELECT array_agg(a.id) INTO ids FROM accounts a WHERE a.kind NOT IN ('Treasury','Loan') AND
 (admin OR (staff AND a.branch=br) OR may_use(u,o,a.id));
 result:=jsonb_build_object(
 'me',(SELECT jsonb_build_object('id',id,'login',login,'name',name,'email',email,'role',r,'portal',portal_name,'branch',br,'totp',totp IS NOT NULL) FROM users WHERE id=u),
 'rights',ARRAY(SELECT permission FROM role_permissions WHERE role=r),
 'organisations',ARRAY(SELECT jsonb_build_object('id',g.id,'name',g.name,'required',g.required,'role',m.role) FROM organisation_users m JOIN organisations g ON g.id=m.org WHERE m.user_id=u ORDER BY g.id),
 'branches',ARRAY(SELECT to_jsonb(x) FROM branches x WHERE NOT staff OR admin OR x.id=br ORDER BY x.id),
 'accounts',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('balance',balance(x.id)::text,'pay',may_use(u,o,x.id,true),
 'holder',coalesce((SELECT name FROM organisations WHERE id=x.org),(SELECT string_agg(us.name,' / ') FROM account_holders h JOIN users us ON us.id=h.customer WHERE h.account=x.id))) FROM accounts x WHERE x.id=ANY(ids) ORDER BY x.id),
 'entries',ARRAY(SELECT jsonb_build_object('account',e.account,'amount',e.paise::text,'ref',t.ref,'at',t.at,'rail',t.rail,'memo',t.memo,'reversal',t.reversal_of::text)
 FROM transactions t JOIN ledger_entries e ON e.tx=t.id WHERE e.account=ANY(ids) ORDER BY t.at DESC,t.id DESC LIMIT 100),
 'beneficiaries',ARRAY(SELECT jsonb_build_object('id',x.id,'name',x.name,'number',a.number,'ready',x.ready_at) FROM beneficiaries x JOIN accounts a ON a.id=x.target WHERE (x.owner_id=u AND o IS NULL) OR x.org=o ORDER BY x.id),
 'orders',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('amount',x.amount::text,'recipient',ac.number,'votes',(SELECT count(*) FROM approvals WHERE order_id=x.id AND decision='Approve'),'voted',EXISTS(SELECT FROM approvals WHERE order_id=x.id AND actor=u))
 FROM orders x JOIN accounts ac ON ac.id=x.target WHERE admin OR (staff AND x.branch=br) OR x.org=o OR (x.maker=u AND o IS NULL AND NOT staff) ORDER BY x.id DESC),
 'templates',ARRAY(SELECT to_jsonb(x) FROM templates x WHERE x.org=o),
 'requests',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('document',doc.label,'assessment',(SELECT decision FROM assessments WHERE request=x.id)) FROM requests x LEFT JOIN kyc_documents doc ON doc.request=x.id WHERE admin OR (staff AND x.branch=br) OR x.org=o OR (NOT staff AND o IS NULL AND x.customer=u) ORDER BY x.id DESC),
 'rates',ARRAY(SELECT to_jsonb(x) FROM interest_configurations x),
 'deposits',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('contribution',x.contribution::text,'maturity',x.start_date+make_interval(months=>x.months)) FROM deposits x WHERE x.account=ANY(ids)),
 'loans',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('amount',x.amount::text,'due_amount',(SELECT (i.principal+i.interest)::text FROM instalments i WHERE i.loan=x.id AND i.payment IS NULL ORDER BY i.n LIMIT 1),'overdue',(SELECT greatest(0,current_date-min(i.due)) FROM instalments i WHERE i.loan=x.id AND i.payment IS NULL),'schedule',ARRAY(SELECT to_jsonb(i)||jsonb_build_object('principal',i.principal::text,'interest',i.interest::text) FROM instalments i WHERE i.loan=x.id ORDER BY n)) FROM loans x WHERE x.funding=ANY(ids)),
 'cards',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('spending_limit',x.spending_limit::text,'credit_line',x.credit_line::text,'debt',CASE WHEN x.kind='Credit card' THEN card_balance(x.id)::text ELSE '0' END,'bills',ARRAY(SELECT to_jsonb(z)||jsonb_build_object('amount',z.amount::text,'received',z.received::text) FROM bills z WHERE z.card=x.id ORDER BY z.cutoff DESC),'events',ARRAY(SELECT jsonb_build_object('event',ce.event,'amount',ce.amount::text,'date',ce.booked,'memo',tr.memo,'ref',tr.ref) FROM card_events ce JOIN transactions tr ON tr.id=ce.tx WHERE ce.card=x.id ORDER BY ce.id DESC LIMIT 100)) FROM cards x WHERE x.account=ANY(ids)),
 'sessions',ARRAY(SELECT jsonb_build_object('id',s.id,'agent',d.agent,'at',d.at,'active',NOT s.revoked AND s.expires>now() AND s.last_seen>now()-make_interval(mins=>(SELECT idle_minutes FROM settings))) FROM sessions s JOIN device_history d ON d.session_id=s.id WHERE s.user_id=u ORDER BY d.at DESC LIMIT 20),
 'notices',ARRAY(SELECT to_jsonb(x) FROM notifications x WHERE x.recipient=u ORDER BY x.id DESC LIMIT 25));
 IF staff OR o IS NOT NULL THEN
 result:=result||jsonb_build_object('audit',ARRAY(SELECT to_jsonb(x) FROM audit_logs x WHERE admin OR (r='Manager' AND x.branch=br) OR (r='Employee' AND x.actor=u) OR x.org=o ORDER BY id DESC LIMIT 250)); END IF;
 IF staff THEN
 result:=result||jsonb_build_object(
 'directory',ARRAY(SELECT jsonb_build_object('id',x.id,'name',x.name,'login',x.login,'active',x.active,'branch',coalesce(c.branch,e.branch),'role',ur.role,'kyc',c.kyc,'accounts',ARRAY(SELECT a.number FROM account_holders h JOIN accounts a ON a.id=h.account WHERE h.customer=c.id AND a.id=ANY(ids))) FROM users x JOIN user_roles ur ON ur.user_id=x.id LEFT JOIN customers c ON c.id=x.id LEFT JOIN employees e ON e.id=x.id WHERE admin OR c.branch=br OR (r='Manager' AND e.branch=br) ORDER BY x.id),
 'alerts',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('ref',t.ref,'score',coalesce((SELECT points FROM risk_scores WHERE tx=t.id),60),'notes',ARRAY(SELECT note FROM fraud_cases WHERE alert=x.id ORDER BY id)) FROM fraud_alerts x JOIN transactions t ON t.id=x.tx WHERE (admin OR (r='Manager' AND x.branch=br)) ORDER BY x.id DESC));
 END IF;
 IF admin THEN
 result:=result||jsonb_build_object('settings',(SELECT to_jsonb(x) FROM settings x),'limits',ARRAY(SELECT to_jsonb(x)||jsonb_build_object('daily',x.daily::text,'per_payment',x.per_payment::text) FROM transaction_limits x),
 'permissions',ARRAY(SELECT to_jsonb(x) FROM role_permissions x),'health',jsonb_build_object('database',current_database(),'backup',(SELECT max(at) FROM backup_status),'unbalanced',(SELECT count(*) FROM reconciliation WHERE net<>0 OR legs<>2)));
 END IF;
 result:=result||jsonb_build_object('denied',ARRAY(SELECT operation FROM restrictions WHERE actor=u),
 'nominees',ARRAY(SELECT to_jsonb(n) FROM nominees n WHERE account=ANY(ids)),
 'trade',ARRAY(SELECT to_jsonb(t)||jsonb_build_object('amount',t.amount::text,'company',g.name) FROM trade_cases t JOIN organisations g ON g.id=t.org WHERE admin OR (r='Manager' AND g.branch=br) OR g.id=o ORDER BY t.id DESC));
 IF admin THEN
  result:=result||jsonb_build_object('companies',ARRAY(SELECT to_jsonb(g) FROM organisations g ORDER BY id),
  'restrictions',ARRAY(SELECT to_jsonb(z) FROM restrictions z),
  'trial',ARRAY(SELECT to_jsonb(z) FROM trial_balance z ORDER BY code),
  'worker',jsonb_build_object('last',(SELECT heartbeat FROM worker_status WHERE name='scheduler'),'ok',EXISTS(SELECT FROM worker_status WHERE heartbeat>now()-interval '40 seconds'),'pending',(SELECT count(*) FROM notifications WHERE NOT delivered),'arrears',(SELECT count(*) FROM instalments WHERE payment IS NULL AND due<current_date)));
 END IF;
 IF o IS NOT NULL THEN
  result:=result||jsonb_build_object(
  'keys',ARRAY(SELECT to_jsonb(k)-'proof' FROM api_keys k WHERE k.org=o AND r='Owner'),
  'quotes',ARRAY(SELECT to_jsonb(q)||jsonb_build_object('paise',q.paise::text,'units',q.units::text,'valid',q.created>now()-interval '15 minutes') FROM fx_quotes q WHERE q.org=o ORDER BY id DESC),
  'imports',ARRAY(SELECT jsonb_build_object('ref',m.ref,'expected',m.paise::text,'actual',comp.p::text) FROM statement_imports m LEFT JOIN LATERAL
   (SELECT sum(e.paise) p FROM transactions t JOIN ledger_entries e ON e.tx=t.id WHERE t.ref=m.ref AND e.account=ANY(ids)) comp ON true WHERE m.org=o ORDER BY m.at DESC),
  'totals',ARRAY(SELECT jsonb_build_object('id',z.id,'debits',coalesce(-sum(e.paise) FILTER(WHERE e.paise<0),0)::text,'credits',coalesce(sum(e.paise) FILTER(WHERE e.paise>0),0)::text) FROM accounts z LEFT JOIN ledger_entries e ON e.account=z.id WHERE z.org=o GROUP BY z.id));
 END IF;
 RETURN result;
END $$;
