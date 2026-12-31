import bcrypt from "bcryptjs";
import {mkdir,mkdtemp,rm,writeFile} from "node:fs/promises";
import path from "node:path";
import {publicConfig} from "../src/lib/deployment";
import {checkDatabase,closePool,query} from "../src/lib/db";
async function main(){
  try{
    publicConfig();
    const db=await checkDatabase();
    const {rows:[rights]}=await query<{unsafe:boolean}>(`SELECT
      (has_schema_privilege(current_user,'shop','CREATE') OR
       pg_has_role(current_user,(SELECT datdba FROM pg_database WHERE datname=current_database()),'MEMBER') OR
       EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='shop' AND c.relkind IN ('r','p') AND pg_has_role(current_user,c.relowner,'MEMBER'))) AS unsafe`);
    if(!rights||rights.unsafe)throw new Error("Runtime account must not own the database or shop tables or have CREATE on shop.");
    if(db.timezone!=="Asia/Kolkata")throw new Error("Runtime DB timezone must be Asia/Kolkata.");
    const {rows:admins}=await query<{password_hash:string}>("SELECT password_hash FROM shop.admin_users WHERE is_active");
    if(!admins.length)throw new Error("No active administrator exists.");
    for(const admin of admins)if(await bcrypt.compare("Admin@Flower123!",admin.password_hash))throw new Error("Change all active default seed passwords in the local admin dashboard before deployment.");
    const dir=path.resolve(process.env.UPLOAD_DIR!);
    await mkdir(dir,{recursive:true});
    const probe=await mkdtemp(path.join(dir,".write-test-"));
    try{await writeFile(path.join(probe,"probe"),"ok",{flag:"wx",mode:0o600});}finally{await rm(probe,{recursive:true,force:true});}
    const {rows:[online]}=await query<{pending:string}>("SELECT count(*)::text AS pending FROM shop.orders WHERE payment_method<>'COD' AND status='PLACED'");
    if(online.pending!=="0")throw new Error("Resolve or expire pending mock online orders before going public.");
    console.log("PASS: public HTTPS, COD-only, restricted database, admin password, timezone and writable upload storage.");
  }catch(e){
    // Driver errors must not print SQL, credentials or connection URLs.
    const message=e instanceof Error&&!("code" in e)?e.message:"Check database connection, permissions and upload volume.";
    console.error("Deployment preflight failed:",message);process.exitCode=1;
  }finally{await closePool();}
}
void main();
