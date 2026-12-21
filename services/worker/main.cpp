#include <pqxx/pqxx>
#include <sw/redis++/redis++.h>
#include <spdlog/spdlog.h>
#include <thread>
#include <chrono>
#include <string_view>
#include <cstdlib>
using namespace std::chrono_literals;
int main(int argc, char** argv){
 if(!std::getenv("REDIS_URL")||!std::getenv("DATABASE_URL"))return 1;
 if(argc>1){
  if(argc!=2 || std::string_view(argv[1])!="--health")return 2;
  try{
   pqxx::connection db(std::getenv("DATABASE_URL"));
   pqxx::read_transaction read(db);
   const auto live=read.exec(
    "SELECT EXISTS(SELECT FROM worker_status WHERE name='scheduler' "
    "AND heartbeat > clock_timestamp()-interval '45 seconds')"
   )[0][0].as<bool>();
   sw::redis::Redis redis(std::getenv("REDIS_URL"));
   return live && redis.ping()=="PONG" ? 0 : 1;
  }catch(...){return 1;}
 }
 for(;;){
  try{
   pqxx::connection db(std::getenv("DATABASE_URL"));
   // Delivery retries must not roll back already collected instalments.
   {
    pqxx::work schedule(db);
    schedule.exec("SELECT run_jobs()");
    schedule.commit();
   }
   sw::redis::Redis redis(std::getenv("REDIS_URL"));
   pqxx::work tx(db);
   for(auto row:tx.exec("SELECT id FROM notifications WHERE NOT delivered ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED")){
    auto id=row[0].as<std::string>();
    redis.command<std::string>("XADD","strata:notifications","MAXLEN","~","10000","*","notification",id);
    tx.exec("UPDATE notifications SET delivered=true WHERE id=$1",pqxx::params{id});
   }
   tx.commit();
  }catch(...){spdlog::error("Worker retry scheduled");}
  std::this_thread::sleep_for(10s);
 }
}
