#pragma once
#include "security.hpp"
#include <drogon/drogon.h>
#include <sw/redis++/redis++.h>
#include <pqxx/pqxx>
#include <spdlog/spdlog.h>
namespace bank {
using Json::Value;
using Tx=pqxx::work;
using Cache=sw::redis::Redis;
using namespace drogon;
inline bool demo(){return env("LOCAL_DEMO")=="1";}
template<class...Args> pqxx::result query(Tx& tx,const string& sql,const Args&...args){
 return tx.exec(sql,pqxx::params{args...});
}
inline Value parse(const string& s){
 Json::CharReaderBuilder builder; Value v; string err;
 std::unique_ptr<Json::CharReader> parser(builder.newCharReader());
 if(!parser->parse(s.data(),s.data()+s.size(),&v,&err))throw Error{400,"Invalid data"};
 return v;
}
inline void throttle(Cache& cache,const string& key,int limit,int seconds){
 auto count=cache.eval<long long>("local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",{key},{std::to_string(seconds)});
 require(count<=limit,"Too many attempts. Please wait.",429);
}
inline void cookie(const HttpResponsePtr& response,string name,string value,int ttl){
 Cookie c(name,value);c.setHttpOnly(true);c.setSecure(!demo()||std::getenv("TLS_COOKIES")!=nullptr);c.setPath("/api");c.setMaxAge(ttl);
 c.setSameSite(Cookie::SameSite::kStrict); response->addCookie(c);
}
inline HttpResponsePtr issue(const string& sid,const string& refresh){
 Value v;v["message"]="Signed in";auto resp=HttpResponse::newHttpJsonResponse(v);
 cookie(resp,"strata",jwt_token(sid),300);cookie(resp,"renew",refresh,28800);return resp;
}
inline bool valid_totp(Cache& c,int u,const string& secret,const string& input){
 auto tm=std::time(nullptr)/30;
 return equal(totp(unseal(secret),tm),input)&&c.set("used:"+std::to_string(u)+":"+std::to_string(tm),"1",60s,sw::redis::UpdateType::NOT_EXIST);
}
inline HttpResponsePtr login(Tx& tx,Cache& c,const Value& b){
 auto name=b["login"].asString(),password=b["password"].asString();
 require(name.size()<80 && password.size()<=128 && !password.empty(),"Invalid credentials");
 auto rows=query(tx,"SELECT usr.id,usr.password_hash,usr.totp,usr.active,coalesce(locked_until>now(),false) locked,ro.portal FROM users usr JOIN user_roles ur ON ur.user_id=usr.id JOIN roles ro ON ro.name=ur.role WHERE usr.login=$1 FOR UPDATE OF usr",name);
 if(rows.empty()){static const auto dummy=hash_password(random_hex());matches(password,dummy);throw Error{401,"Invalid credentials"};}
 auto r=rows[0];int u=r[0].as<int>(); auto uid=std::to_string(u);
 require(!r[4].as<bool>(),"Login temporarily locked",429);
 if(!r[3].as<bool>()||r[5].as<string>()!=b["portal"].asString()||!matches(password,r[1].as<string>(""))){
 query(tx,"UPDATE users SET failures=failures+1,locked_until=CASE WHEN failures+1>=5 THEN now()+interval '15 minutes' END WHERE id=$1",u);
 query(tx,"INSERT INTO audit_logs(actor,action) VALUES($1,'Login failed')",u);tx.commit();throw Error{401,"Invalid credentials"};
 }
 Value resp;auto challenge=random_hex(),reference=random_hex(8),otp=mailbox_code(reference);
 resp["challenge"]=challenge;resp["totp"]=!r[2].is_null();
 if(r[2].is_null()){
  require(demo(),"Enrol an authenticator before using this environment",403);
  resp["delivery"]=reference;
 }
 c.set("challenge:"+challenge,uid+":"+digest(challenge+otp)+":"+digest(r[1].as<string>()+r[2].as<string>("")),180s);
 return HttpResponse::newHttpJsonResponse(resp);
}
inline HttpResponsePtr verify(Tx& tx,Cache& c,const Value& b,const string& agent){
 auto challenge=b["challenge"].asString(),input=b["code"].asString(),key="challenge:"+challenge;
 auto record=c.get(key); require(record.has_value(),"Challenge expired");
 auto pos=record->find(':');int u=std::stoi(record->substr(0,pos));
 throttle(c,"attempt:"+challenge,4,181); throttle(c,"mfa:"+std::to_string(u),12,180);
 auto rows=query(tx,"SELECT totp,password_hash FROM users WHERE id=$1 AND active AND (locked_until IS NULL OR locked_until<=now()) FOR UPDATE",u);
 require(!rows.empty());
 require(equal(record->substr(pos+66),digest(rows[0][1].as<string>()+rows[0][0].as<string>(""))),"Credentials changed. Start again.");
 if(input.size()==24&&!rows[0][0].is_null()){
  auto recovery=query(tx,"DELETE FROM recovery_codes WHERE user_id=$1 AND proof=$2 RETURNING user_id",u,digest("recovery:"+input));
  require(!recovery.empty(),"Invalid recovery code");
  query(tx,"UPDATE sessions SET revoked=true WHERE user_id=$1",u);
  query(tx,"UPDATE users SET totp=NULL WHERE id=$1",u);
  query(tx,"DELETE FROM recovery_codes WHERE user_id=$1",u);
  query(tx,"INSERT INTO audit_logs(actor,action) VALUES($1,'Authenticator recovery')",u);
 }else require(rows[0][0].is_null()?equal(record->substr(pos+1,64),digest(challenge+input)):valid_totp(c,u,rows[0][0].as<string>(),input),"Invalid verification code");
 require(c.del(key)==1,"Challenge expired");
 query(tx,"UPDATE users SET failures=0,locked_until=NULL WHERE id=$1",u);
 auto refresh=random_hex(),sid=query(tx,"INSERT INTO sessions(user_id,refresh_hash) VALUES($1,$2) RETURNING id",u,digest(refresh))[0][0].as<string>();
 query(tx,"INSERT INTO device_history(user_id,session_id,agent) VALUES($1,$2,$3)",u,sid,agent.substr(0,180));
 query(tx,"INSERT INTO audit_logs(actor,action) VALUES($1,'MFA login')",u);
 return issue(sid,refresh);
}
inline void check_pin(Tx& tx,Cache& c,int u,const Value& b){
 auto key="pin:"+std::to_string(u); throttle(c,key,5,600);
 auto hash=query(tx,"SELECT pin_hash FROM users WHERE id=$1",u)[0][0].as<string>("");
 require(matches(b["pin"].asString(),hash),"Invalid transaction PIN",403);c.del(key);
}
}
