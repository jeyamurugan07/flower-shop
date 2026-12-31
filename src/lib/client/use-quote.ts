"use client";
import {useEffect,useState,useCallback} from "react";
import {send,errorMessage} from "./api";
import {cartPayload} from "./cart";
import type {CartState,Quote} from "./types";
export function useQuote(cart:CartState){
  const request=cart.delivery&&cart.lines.length?JSON.stringify(cartPayload(cart)):"";
  const [revision,setRevision]=useState(0),[state,setState]=useState<{key:string;quote:Quote|null;error:string}|null>(null);
  const key=request+"|"+revision;
  useEffect(()=>{if(!request)return;const controller=new AbortController();
    send<Quote>("/api/cart/validate","POST",JSON.parse(request),controller.signal).then(quote=>{if(!controller.signal.aborted)setState({key,quote,error:""});}).catch(e=>{if(!controller.signal.aborted)setState({key,quote:null,error:errorMessage(e)});});
    return()=>controller.abort();
  },[key,request]);
  const refresh=useCallback(()=>setRevision(v=>v+1),[]);
  return {quote:state?.key===key?state.quote:null,error:state?.key===key?state.error:"",loading:!!request&&state?.key!==key,refresh};
}
