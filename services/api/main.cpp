#include "extensions.hpp"
#include <sstream>
namespace bank {
bool allowed(const string& origin){
 std::istringstream s(env("ORIGINS"));string entry;
 while(std::getline(s,entry,','))if(entry==origin&&!origin.empty())return true;
 return false;
}
HttpResponsePtr dispatch(const HttpRequestPtr& req,const string& path,Tx& tx,Cache& cache){
 Value response;
 if(path=="health"){response["ok"]=cache.ping()=="PONG"&&!tx.exec("SELECT 1").empty();return HttpResponse::newHttpJsonResponse(response);}
 if(path=="feed"&&req->method()==Get){
  throttle(cache,"feed:"+peer(req),60,60);
  string auth=req->getHeader("authorization");require(auth.starts_with("Bearer sk_")&&auth.size()==74,"API key required",401);
  return HttpResponse::newHttpJsonResponse(parse(query(tx,"SELECT read_feed($1)",digest("api:"+auth.substr(7)))[0][0].as<string>()));
 }
 require(req->method()==Post && allowed(req->getHeader("origin")) && req->getHeader("x-strata")=="1","Invalid request origin",403);
 auto body=req->getJsonObject();require(body&&body->isObject(),"Invalid request",400);auto& b=*body;
 throttle(cache,"ip:"+peer(req),500,60);
 if(path=="branches")return HttpResponse::newHttpJsonResponse(parse(tx.exec("SELECT json_agg(b ORDER BY b.id) FROM branches b")[0][0].as<string>()));
 if(path=="apply"){
  throttle(cache,"apply:"+peer(req),20,600);
  secure_document(b);
  response["message"]="Application #"+query(tx,"SELECT intake($1::jsonb)",b.toStyledString())[0][0].as<string>()+" received";
  return HttpResponse::newHttpJsonResponse(response);
 }
 if(path=="login"){throttle(cache,"auth:"+peer(req),70,60);return login(tx,cache,b);}
 if(path=="verify")return verify(tx,cache,b,req->getHeader("user-agent"));
 const string live=" AND s.user_id=usr.id AND usr.active AND NOT s.revoked AND s.expires>now() AND s.last_seen>now()-make_interval(mins=>(SELECT idle_minutes FROM settings))";
 if(path=="refresh"){
  auto token=random_hex();
  auto r=query(tx,"UPDATE sessions s SET refresh_hash=$1,last_seen=now() FROM users usr WHERE s.refresh_hash=$2"+live+" RETURNING s.id",digest(token),digest(req->getCookie("renew")));
  require(!r.empty());return issue(r[0][0].as<string>(),token);
 }
 auto sid=session_id(req->getCookie("strata"));
 auto s=query(tx,"UPDATE sessions s SET last_seen=now() FROM users usr WHERE s.id=$1"+live+" RETURNING s.user_id,s.expires>now()+interval '7 hours 55 minutes'",sid);
 require(!s.empty());int u=s[0][0].as<int>();auto org=b.get("org",0).asInt();
 if(path=="logout"){
  query(tx,"UPDATE sessions SET revoked=true WHERE id=$1",sid);
  auto r=HttpResponse::newHttpJsonResponse(Value(Json::objectValue));cookie(r,"strata","",0);cookie(r,"renew","",0);return r;
 }
 if(path=="dashboard")response=parse(query(tx,"SELECT dashboard($1,nullif($2::int,0))",u,org)[0][0].as<string>());
 else if(path=="command"){
  auto op=b["op"].asString();auto data=b["data"];
  require(data.isObject()&&!data.isMember("pin")&&!data.isMember("password"),"Invalid command",400);
  if(op=="register")data.removeMember("sealed");
  if(op!="revoke")check_pin(tx,cache,u,b);
  if(op=="pay"){
   require(data["items"].isArray(),"Payment lines required",400);
   for(auto& row:data["items"]){
    auto p=row["amount"].asString();
    require(!p.empty()&&p.size()<=13&&p.find_first_not_of("0123456789")==string::npos,"Enter a positive amount",400);
    if(std::stoll(p)>=20000000)require(s[0][1].as<bool>(),"Sign in again to authorise this high-value transfer",403);
   }
  }
  response=parse(query(tx,"SELECT bank_command($1,nullif($2::int,0),$3,$4::jsonb,$5::uuid)",u,org,op,data.toStyledString(),b["key"].asString())[0][0].as<string>());
 }else if(path=="totp"){
  check_pin(tx,cache,u,b);
  require(query(tx,"SELECT totp IS NULL FROM users WHERE id=$1 FOR UPDATE",u)[0][0].as<bool>(),"Use account recovery before changing an enrolled authenticator",403);
  auto key="enrol:"+sid;
  if(b["code"].asString().empty()){
   string raw(20,0);randombytes_buf(raw.data(),raw.size());cache.set(key,seal(raw),180s);
   response["secret"]=encode32(raw);
  }else{
   auto secret=cache.get(key);require(secret&&valid_totp(cache,u,*secret,b["code"].asString()),"Invalid authenticator code",403);
   query(tx,"UPDATE users SET totp=$1 WHERE id=$2",*secret,u);cache.del(key);
   query(tx,"UPDATE sessions SET revoked=true WHERE user_id=$1 AND id<>$2",u,sid);
   query(tx,"INSERT INTO audit_logs(actor,action) VALUES($1,'Authenticator added')",u);
   query(tx,"DELETE FROM recovery_codes WHERE user_id=$1",u);
   for(int j=0;j<4;j++){
    auto backup=random_hex(12);response["codes"].append(backup);
    query(tx,"INSERT INTO recovery_codes(user_id,proof) VALUES($1,$2)",u,digest("recovery:"+backup));
   }
   response["message"]="Authenticator enabled";
  }
 }else if(path=="activate"){
  check_pin(tx,cache,u,b);
  auto pass=b["password"].asString(),pin=b["newPin"].asString();
  require(pass.size()>=12&&pass.size()<=128&&pin.size()==6&&pin.find_first_not_of("0123456789")==string::npos,"Use 12–128 characters and a six digit PIN",400);
  auto r=query(tx,"UPDATE users usr SET password_hash=$1,pin_hash=$2,active=true FROM customers c,employees e,user_roles ur WHERE usr.id=c.id AND usr.id=$3 AND usr.password_hash IS NULL AND c.kyc='Verified' AND c.branch=e.branch AND e.id=$4 AND ur.user_id=e.id AND ur.role='Manager' RETURNING usr.id",hash_password(pass),hash_password(pin),b["id"].asInt(),u);
  require(!r.empty(),"Activation denied",403);
  query(tx,"INSERT INTO audit_logs(actor,action,subject) VALUES($1,'Activated customer',$2)",u,r[0][0].as<string>());
  response["message"]="Customer activated";
 }else response=extended(tx,cache,u,org,path,b);
 return HttpResponse::newHttpJsonResponse(response);
}
HttpResponsePtr failure(int status,string msg){
 Value body;body["error"]=msg;auto r=HttpResponse::newHttpJsonResponse(body);
 r->setStatusCode(static_cast<HttpStatusCode>(status));return r;
}
void route(const HttpRequestPtr& req,std::function<void(const HttpResponsePtr&)>&& cb,string path){
 HttpResponsePtr result;
 try{
  thread_local Cache cache(env("REDIS_URL"));
  thread_local std::unique_ptr<pqxx::connection> connection;
  if(!connection||!connection->is_open())connection=std::make_unique<pqxx::connection>(env("DATABASE_URL"));
  Tx tx(*connection);
  result=dispatch(req,path,tx,cache);tx.commit();
 }catch(const Error& e){result=failure(e.code,e.message);}
 catch(const pqxx::sql_error& e){
  string msg="Invalid data or duplicate record";
  if(e.sqlstate()=="P0001"){msg=e.what();msg=msg.substr(0,msg.find('\n'));if(msg.starts_with("ERROR:"))msg.erase(0,6);}
  result=failure(422,msg);
 }catch(const Json::Exception&){result=failure(400,"Invalid fields");}
 catch(const std::exception&){spdlog::warn("Service failure during request");result=failure(503,"Service unavailable");}
 result->addHeader("Cache-Control","no-store");result->addHeader("X-Content-Type-Options","nosniff");
 result->addHeader("Content-Security-Policy","default-src 'none'; frame-ancestors 'none'");cb(result);
}
}
int main(){
 using namespace bank;
 try{
 if(sodium_init()<0||env("SIGN_KEY").size()<64||env("DELIVERY_KEY").size()<64)return 1;

 app().setClientMaxBodySize(110000).setThreadNum(4).setLogLevel(trantor::Logger::kWarn)
 .addListener(std::getenv("IN_CONTAINER")?"0.0.0.0":"127.0.0.1",std::getenv("STRATA_PORT")?std::stoi(env("STRATA_PORT")):8080);
 app().registerHandler("/api/{1}",&route,{Get,Post});
 spdlog::info("Strata API starting on port {}",std::getenv("STRATA_PORT")?env("STRATA_PORT"):"8080"); app().run();
 }catch(...){spdlog::error("Startup failed. Check environment and migrations");return 1;}
}
