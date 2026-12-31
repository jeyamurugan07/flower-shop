import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {relativeFile,dumpEnvironment,verifyBackup} from "../scripts/backup.mjs";
test("backup connection does not put password on command line; rejects unsupported parameters and traversal",()=>{
  const env=dumpEnvironment("postgresql://flower_app:p%40ss@127.0.0.1:5433/flower_shop?sslmode=verify-full",{PGSERVICE:"other"});
  assert.equal(env.PGPASSWORD,"p@ss");assert.equal(env.PGPORT,"5433");assert.equal(env.PGDATABASE,"flower_shop");assert.equal(env.PGSSLMODE,"verify-full");assert.equal(env.PGSERVICE,undefined);
  assert.throws(()=>dumpEnvironment("postgresql://x:y@localhost/db?options=x"),/Unsupported/);
  for(const value of ["../database.dump","/top","uploads/../x","uploads\\a","C:/x","uploads//x"])assert.throws(()=>relativeFile(value));
});
test("backup manifest verification catches tampering, extra files and path traversal",async()=>{
  const root=await mkdtemp(path.join(tmpdir(),"flower-backup-test-"));
  try{
    await mkdir(path.join(root,"uploads"));const data=Buffer.from("fake archive for checksum unit test");
    const row={path:"database.dump",bytes:data.length,sha256:createHash("sha256").update(data).digest("hex")};
    await writeFile(path.join(root,"database.dump"),data);
    const manifest={format:1,createdAt:"test",files:[row]};const save=()=>writeFile(path.join(root,"manifest.json"),JSON.stringify(manifest));
    await save();assert.equal((await verifyBackup(root,false)).files,1);
    await writeFile(path.join(root,"uploads","unexpected"),"extra");await assert.rejects(verifyBackup(root,false),/Unexpected/);
    await rm(path.join(root,"uploads","unexpected"));await writeFile(path.join(root,"database.dump"),"changed");
    await assert.rejects(verifyBackup(root,false),/integrity/);
    manifest.files[0].path="../outside";await save();await assert.rejects(verifyBackup(root,false),/relative/);
  }finally{await rm(root,{recursive:true,force:true});}
});
