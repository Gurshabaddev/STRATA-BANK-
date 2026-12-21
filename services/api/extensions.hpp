#pragma once
#include "auth.hpp"
namespace bank {
inline string peer(const HttpRequestPtr& req){
 auto direct=req->peerAddr().toIp();
 // Only a proxy sharing the deployment secret can supply the client address.
 if(std::getenv("PROXY_KEY")&&equal(req->getHeader("x-strata-proxy"),env("PROXY_KEY"))){
  const auto& source=req->getHeader("x-strata-client");
  if(!source.empty()&&source.size()<=64)return source;
 }
 return direct;
}
inline void secure_document(Value& input){
 input.removeMember("sealed");
 if(!input.isMember("evidence"))return;
 auto file=input["evidence"].asString();input.removeMember("evidence");
 require(file.size()<=66000&&(file.starts_with("data:application/pdf;base64,JVBER")||file.starts_with("data:text/plain;base64,")),"Use synthetic PDF or text up to 48 KiB",400);
 input["sealed"]=seal(file,"kyc-vault");
}
inline Value extended(Tx& tx,Cache& cache,int u,int org,const string& path,const Value& b){
 Value reply;
 if(path=="page"){
  return parse(query(tx,"SELECT read_page($1,nullif($2::int,0),$3,$4,$5,$6,$7)",u,org,b["section"].asString(),b["q"].asString(),b["account"].asInt(),b["offset"].asInt(),b.get("limit",100).asInt())[0][0].as<string>());
 }
 if(path=="evidence"){
  auto box=query(tx,"SELECT read_evidence($1,$2)",u,b["id"].asInt())[0][0].as<string>();
  reply["file"]=unseal(box,"kyc-vault"); return reply;
 }
 check_pin(tx,cache,u,b);
 if(path=="provision"){
  auto pass=b["password"].asString(),pin=b["newPin"].asString();
  require(pass.size()>=12&&pass.size()<=128&&pin.size()==6&&pin.find_first_not_of("0123456789")==string::npos,"Use a 12–128 character password and six-digit PIN",400);
  Value fields;for(const auto& k:{"login","name","role","company","legal","branch"})if(b.isMember(k)&&!b[k].asString().empty())fields[k]=b[k];
  reply["message"]=query(tx,"SELECT provision($1,$2::jsonb,$3,$4)",u,fields.toStyledString(),hash_password(pass),hash_password(pin))[0][0].as<string>();
 }else if(path=="issue-key"){
  auto token="sk_"+random_hex();
  query(tx,"SELECT issue_key($1,$2,$3,$4)",u,org,b["label"].asString(),digest("api:"+token));
  reply["key"]=token;
 }else if(path=="credentials"){
  auto current=b["current"].asString(),pass=b["password"].asString(),pin=b["newPin"].asString();
  auto r=query(tx,"SELECT password_hash FROM users WHERE id=$1 FOR UPDATE",u);
  throttle(cache,"update:"+std::to_string(u),6,900);
  require(matches(current,r[0][0].as<string>()),"Check current password",403);
  require(pass.size()>=12&&pass.size()<=128&&pin.size()==6&&pin.find_first_not_of("0123456789")==string::npos,"Use a 12–128 character password and six-digit PIN",400);
  query(tx,"UPDATE users SET password_hash=$1,pin_hash=$2 WHERE id=$3",hash_password(pass),hash_password(pin),u);
  query(tx,"UPDATE sessions SET revoked=true WHERE user_id=$1",u);
  query(tx,"INSERT INTO audit_logs(actor,action) VALUES($1,'Credentials rotated')",u);
  reply["message"]="Credentials updated. Sign in again.";
 }else throw Error{404,"Unknown endpoint"};
 return reply;
}
}
