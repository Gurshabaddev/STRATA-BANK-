#include "../services/api/security.hpp"
int main(){
 using namespace bank;
 if(sodium_init()<0)return 1;
 auto p=random_hex(),hashed=hash_password(p);
 if(!matches(p,hashed)||matches(p+"1",hashed)||!hashed.starts_with("$argon2id$"))return 2;
 if(totp("12345678901234567890",1)!="287082")return 3;
 if(encode32("fooba")!="MZXW6YTB")return 4;
 return 0;
}
