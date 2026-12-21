#pragma once
#include <sodium.h>
#include <openssl/hmac.h>
#include <jwt-cpp/jwt.h>
#include <chrono>
#include <string>
#include <stdexcept>
#include <array>
#include <vector>
using namespace std::chrono_literals;
namespace bank {
using std::string;
struct Error { int code; string message; };
inline void require(bool ok,string reason="Authentication required",int status=401){
 if(!ok) throw Error{status,reason};
}
inline string env(const char* name){
 auto v=std::getenv(name);
 if(!v||!*v) throw std::runtime_error("Missing configuration");
 return v;
}
inline string random_hex(size_t n=32){
 string raw(n,'\0'),out(2*n+1,'\0'); randombytes_buf(raw.data(),n);
 sodium_bin2hex(out.data(),out.size(),(const unsigned char*)raw.data(),n);
 out.resize(2*n); return out;
}
inline string hash_password(const string& value){
 char out[crypto_pwhash_STRBYTES];
 if(crypto_pwhash_str_alg(out,value.data(),value.size(),crypto_pwhash_OPSLIMIT_INTERACTIVE,
   crypto_pwhash_MEMLIMIT_INTERACTIVE,crypto_pwhash_ALG_ARGON2ID13)) throw std::bad_alloc();
 return out;
}
inline bool matches(const string& raw,const string& hash){
 return !hash.empty() && !crypto_pwhash_str_verify(hash.c_str(),raw.data(),raw.size());
}
inline string digest(const string& s){
 auto key=env("SIGN_KEY");
 unsigned char out[32]; char hex[65];
 crypto_generichash(out,sizeof out,(const unsigned char*)s.data(),s.size(),(const unsigned char*)key.data(),32);
 sodium_bin2hex(hex,sizeof hex,out,sizeof out); return hex;
}
inline bool equal(const string& a,const string& b){
 return a.size()==b.size()&&!sodium_memcmp(a.data(),b.data(),a.size());
}
inline string jwt_token(const string& sid){
 return jwt::create().set_issuer("strata").set_subject(sid).set_expires_at(std::chrono::system_clock::now()+5min).sign(jwt::algorithm::hs256{env("SIGN_KEY")});
}
inline string session_id(const string& token){
 try{
 auto d=jwt::decode(token);
 jwt::verify().allow_algorithm(jwt::algorithm::hs256{env("SIGN_KEY")}).with_issuer("strata").verify(d);
 return d.get_subject();
 }catch(...){throw Error{401,"Session expired"};}
}
inline string code(int number){return std::to_string(1000000+number%1000000).substr(1);}
inline string totp(const string& raw,uint64_t counter){
 unsigned char msg[8],out[EVP_MAX_MD_SIZE]; unsigned len=0;
 for(int i=7;i>=0;i--){msg[i]=counter&255; counter>>=8;}
 if(!HMAC(EVP_sha1(),raw.data(),(int)raw.size(),msg,8,out,&len))throw std::runtime_error("TOTP");
 auto p=out+(out[19]&15);
 return code(((p[0]&127)<<24)|(p[1]<<16)|(p[2]<<8)|p[3]);
}
inline string encode32(const string& raw){
 string alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",out; unsigned buf=0,bits=0;
 for(unsigned char c:raw){buf=(buf<<8)|c;bits+=8;while(bits>=5){bits-=5;out+=alphabet[(buf>>bits)&31];}}
 return out;
}
inline string seal(const string& raw,const string& context="totp-encryption"){
 string key=digest(context), box(24+16+raw.size(),0);
 auto ptr=(unsigned char*)box.data(); randombytes_buf(ptr,24);
 crypto_secretbox_easy(ptr+24,(const unsigned char*)raw.data(),raw.size(),ptr,(const unsigned char*)key.data());
 string s(2*box.size()+1,0); sodium_bin2hex(s.data(),s.size(),ptr,box.size());s.pop_back();return s;
}
inline string unseal(const string& hex,const string& context="totp-encryption"){
 require((context=="totp-encryption"?hex.size()==120:hex.size()>80&&hex.size()<=160000)&&hex.size()%2==0);
 auto key=digest(context);std::vector<unsigned char> buf(hex.size()/2);string s(buf.size()-40,0);
 require(!sodium_hex2bin(buf.data(),buf.size(),hex.c_str(),hex.size(),nullptr,nullptr,nullptr));
 require(!crypto_secretbox_open_easy((unsigned char*)s.data(),buf.data()+24,buf.size()-24,buf.data(),(const unsigned char*)key.data()));
 return s;
}
inline string mailbox_code(const string& reference){
 auto key=env("DELIVERY_KEY"); require(key.size()>=64,"Missing delivery configuration",503);
 unsigned char mac[EVP_MAX_MD_SIZE];unsigned n=0;
 if(!HMAC(EVP_sha256(),key.data(),(int)key.size(),(const unsigned char*)reference.data(),reference.size(),mac,&n))throw std::runtime_error("Delivery unavailable");
 return code(((mac[0]&127)<<24)|(mac[1]<<16)|(mac[2]<<8)|mac[3]);
}
}
