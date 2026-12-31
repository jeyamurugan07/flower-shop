export class ClientApiError extends Error {
  constructor(public readonly status:number,public readonly code:string,message:string){super(message);this.name="ClientApiError";}
}
type Envelope<T>={ok:true;data:T}|{ok:false;error:{code:string;message:string}};
export async function api<T>(path:string,options:RequestInit={}):Promise<T>{
  let response:Response;
  try { response=await fetch(path,{...options,credentials:"same-origin",cache:"no-store"}); }
  catch(e){if(e instanceof Error&&e.name==="AbortError")throw e;throw new ClientApiError(0,"NETWORK","Could not reach the store. Please retry.");}
  let body:Envelope<T>;
  try{body=await response.json();}catch{throw new ClientApiError(response.status,"BAD_RESPONSE","Unexpected server response.");}
  if(!response.ok||!body.ok){
    if(!body.ok){
      if(response.status===401&&body.error.code==="AUTH_REQUIRED"&&path.startsWith("/api/admin/")&&path!=="/api/admin/session"&&typeof window!=="undefined")window.dispatchEvent(new Event("petal-admin-expired"));
      throw new ClientApiError(response.status,body.error.code,body.error.message);
    }
    throw new ClientApiError(response.status,"HTTP_ERROR","Request failed.");
  }
  return body.data;
}
export function send<T>(path:string,method:string,body?:unknown,signal?:AbortSignal){
  return api<T>(path,{method,headers:body===undefined?undefined:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),signal});
}
export function errorMessage(error:unknown):string{return error instanceof Error?error.message:"Something went wrong. Please try again.";}
