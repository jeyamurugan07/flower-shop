"use client";
import {usePathname} from "next/navigation";
import {Header,Footer} from "./header";
export function ShopShell({children}:{children:React.ReactNode}){
  const path=usePathname();
  if(path==="/admin"||path.startsWith("/admin/"))return <>{children}</>;
  return <><Header/><main>{children}</main><Footer/></>;
}
