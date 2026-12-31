import {appOrigin,secret} from "../http";

export function simulationEnabled():boolean {
  return process.env.PUBLIC_DEPLOYMENT!=="1" && process.env.PAYMENT_MODE==="simulation"
    && ["localhost","127.0.0.1","[::1]"].includes(appOrigin().hostname);
}

/** Fail closed for the explicitly enabled public deployment. No mock gateway. */
export function publicConfig(): URL {
  const required=(name:string)=>{if(!process.env[name]?.trim())throw new Error("Missing "+name);return process.env[name]!;};
  if(required("PUBLIC_DEPLOYMENT")!=="1")throw new Error("Set PUBLIC_DEPLOYMENT=1 for public deployment.");
  required("APP_URL");
  const url=appOrigin();
  if(url.protocol!=="https:" || ["localhost","127.0.0.1","[::1]"].includes(url.hostname))throw new Error("Public APP_URL must be an HTTPS origin with a non-loopback host.");
  if(required("PAYMENT_MODE")!=="cod-only")throw new Error("Public deployment supports PAYMENT_MODE=cod-only only.");
  secret("SESSION_SECRET");secret("PAYMENT_WEBHOOK_SECRET");
  if(required("STORAGE_DRIVER")!=="local")throw new Error("Only STORAGE_DRIVER=local is implemented.");
  required("UPLOAD_DIR");
  const minutes=Number(process.env.PAYMENT_EXPIRY_MINUTES??"15");
  if(!Number.isInteger(minutes)||minutes<1||minutes>120)throw new Error("Invalid PAYMENT_EXPIRY_MINUTES.");
  const raw=required("DATABASE_URL");
  try{
    const db=new URL(raw);
    if(!["postgres:","postgresql:"].includes(db.protocol)||!db.hostname||!db.username||!db.password||!db.pathname.slice(1))throw new Error();
  }catch{throw new Error("DATABASE_URL must specify a PostgreSQL host, database and restricted credentials.");}
  return url;
}
