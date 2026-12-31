// Cross-platform logical backup. Stop all application/DB writers first.
// No connection password, raw URL, environment file or customer rows are logged.
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {mkdir,stat,lstat,readdir,copyFile,writeFile,readFile,realpath,rename,rm} from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";

function fail(message){throw new Error(message);}
export function relativeFile(name){
  if(typeof name!=="string"||!name||name.includes("\\")||name.split("/").some(p=>!p||p==="."||p===".."||p.includes(":"))||name.startsWith("/"))fail("Invalid relative backup file path.");
  return name;
}
async function hash(file){
  const h=createHash("sha256");for await(const bytes of createReadStream(file))h.update(bytes);return h.digest("hex");
}
async function walk(root,prefix=""){
  const result=[];
  for(const item of await readdir(root,{withFileTypes:true})){
    const rel=relativeFile(prefix+item.name),file=path.join(root,item.name);
    if(item.isSymbolicLink()||(!item.isDirectory()&&!item.isFile()))fail("Backup refuses symbolic links and special files.");
    if(item.isDirectory())result.push(...await walk(file,rel+"/"));else result.push(rel);
  }
  return result.sort();
}
function run(bin,args,env){
  return new Promise((resolve,reject)=>{
    const child=spawn(bin,args,{env,stdio:"ignore",windowsHide:true});
    child.once("error",()=>reject(new Error("PostgreSQL client executable could not be started.")));
    child.once("exit",code=>code===0?resolve():reject(new Error("PostgreSQL client command failed; check client version, credentials and permissions.")));
  });
}
export function dumpEnvironment(raw,env=process.env){
  let url;try{url=new URL(raw);}catch{fail("Set a separate BACKUP_DATABASE_URL for the authorized backup role.");}
  if(!["postgres:","postgresql:"].includes(url.protocol)||!url.hostname||!url.username||!url.password||!url.pathname.slice(1))fail("Invalid BACKUP_DATABASE_URL.");
  const safe={...env};
  // Remove inherited libpq settings that can override the explicit target.
  for(const key of Object.keys(safe))if(key.startsWith("PG"))delete safe[key];
  for(const [key] of url.searchParams)if(!["sslmode","sslrootcert","sslcert","sslkey"].includes(key))fail("Unsupported backup connection parameter.");
  const sslmode=url.searchParams.get("sslmode");
  if(sslmode&&!["disable","allow","prefer","require","verify-ca","verify-full"].includes(sslmode))fail("Invalid TLS mode.");
  Object.assign(safe,{PGHOST:url.hostname.replace(/^\[|\]$/g,""),PGPORT:url.port||"5432",
    PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGDATABASE:decodeURIComponent(url.pathname.slice(1)),PGCONNECT_TIMEOUT:"10"});
  for(const [key,variable] of Object.entries({sslmode:"PGSSLMODE",sslrootcert:"PGSSLROOTCERT",sslcert:"PGSSLCERT",sslkey:"PGSSLKEY"}))if(url.searchParams.has(key))safe[variable]=url.searchParams.get(key);
  return safe;
}
export async function verifyBackup(dir,checkArchive=true){
  const root=await realpath(dir);
  const manifest=JSON.parse(await readFile(path.join(root,"manifest.json"),"utf8"));
  if(manifest.format!==1||!Array.isArray(manifest.files))fail("Unsupported backup manifest.");
  const expected=new Set();
  for(const row of manifest.files){
    const rel=relativeFile(row.path);
    if(!(rel==="database.dump"||rel.startsWith("uploads/"))||expected.has(rel)||typeof row.sha256!=="string"||!/^[a-f0-9]{64}$/.test(row.sha256)||!Number.isSafeInteger(row.bytes)||row.bytes<0)fail("Invalid or duplicate manifest entry.");
    expected.add(rel);
    const file=path.join(root,rel),info=await lstat(file);
    if(!info.isFile()||await realpath(file)!==file||info.size!==row.bytes||await hash(file)!==row.sha256)fail("Backup integrity check failed.");
  }
  if(!expected.has("database.dump"))fail("Database dump missing.");
  const actual=await walk(root);
  if(actual.length!==expected.size+1||!actual.every(x=>x==="manifest.json"||expected.has(x)))fail("Unexpected or missing backup file.");
  if(checkArchive)await run(process.env.PG_RESTORE_BIN||"pg_restore",["--list",path.join(root,"database.dump")],process.env);
  return {files:expected.size,createdAt:manifest.createdAt};
}
async function create(){
  if(process.env.BACKUP_QUIESCED!=="1")fail("Stop all app instances, expiry jobs and any other DB/upload writers, then set BACKUP_QUIESCED=1.");
  const env=dumpEnvironment(process.env.BACKUP_DATABASE_URL);
  const uploads=await realpath(process.env.UPLOAD_DIR||"public/uploads");
  const base=path.resolve(process.env.BACKUP_DIR||"backups");
  await mkdir(base,{recursive:true,mode:0o700});
  const root=await realpath(base);
  if(root===uploads||root.startsWith(uploads+path.sep)||uploads.startsWith(root+path.sep))fail("Backup directory and upload directory must not overlap.");
  const name="flower-"+new Date().toISOString().replace(/[:.]/g,"-")+"-"+process.pid;
  const partial=path.join(root,name+".partial"),final=path.join(root,name);
  await mkdir(partial,{mode:0o700});
  try{
    const dump=path.join(partial,"database.dump");
    await run(process.env.PG_DUMP_BIN||"pg_dump",["--format=custom","--no-password","--file",dump],env);
    await mkdir(path.join(partial,"uploads"),{mode:0o700});
    for(const rel of await walk(uploads)){
      const dest=path.join(partial,"uploads",rel);await mkdir(path.dirname(dest),{recursive:true,mode:0o700});await copyFile(path.join(uploads,rel),dest);
    }
    const files=[];
    for(const rel of await walk(partial)){
      const file=path.join(partial,rel);files.push({path:rel,bytes:(await stat(file)).size,sha256:await hash(file)});
    }
    await writeFile(path.join(partial,"manifest.json"),JSON.stringify({format:1,createdAt:new Date().toISOString(),files},null,2)+"\n",{flag:"wx",mode:0o600});
    await verifyBackup(partial);
    await rename(partial,final);
    console.log("PASS: database archive and upload files verified:",final);
  }catch(e){await rm(partial,{recursive:true,force:true});throw e;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{
    if(process.argv[2]==="verify"){if(!process.argv[3])fail("Provide the backup directory.");const info=await verifyBackup(process.argv[3]);console.log("PASS: backup archive listing and",info.files,"file checksums verified.");}
    else if(process.argv[2])fail("Use backup:create or backup:verify.");
    else await create();
  }catch(e){
    // Never emit filesystem/command arguments from errors that could contain credentials.
    console.error("FAIL:",e instanceof Error&&!("code" in e)?e.message:"Backup file or connection operation failed.");process.exitCode=1;
  }
}
