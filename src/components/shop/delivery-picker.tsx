"use client";
import {useState} from "react";
import {api,send,errorMessage} from "@/lib/client/api";
import {setDelivery,useCart,money,istDate} from "@/lib/client/cart";
import type {DeliveryInfo,Slot} from "@/lib/client/types";
import {Notice} from "./ui";

export function DeliveryPicker({compact=false}:{compact?:boolean}){
  const cart=useCart();
  const [pincode,setPincode]=useState(""),[info,setInfo]=useState<DeliveryInfo|null>(null),[date,setDate]=useState(""),[slots,setSlots]=useState<Slot[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const selected=cart.delivery;
  const activePincode=pincode||selected?.pincode||"";
  async function check(){
    setError("");setBusy(true);setSlots([]);setInfo(null);
    try{
      const data=await api<DeliveryInfo>("/api/delivery/pincode?pincode="+encodeURIComponent(activePincode));
      setInfo(data);
      if(!data.serviceable){setError("This pincode is outside the available delivery area.");return;}
      setPincode(data.pincode);setDate(selected?.pincode===data.pincode&&selected.date>=data.today!?selected.date:data.today||"");
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  async function findSlots(){
    setError("");setBusy(true);setSlots([]);
    try{
      if(!info?.serviceable||!date)throw Error("Check your pincode and select a date.");
      const r=await send<Slot[]>("/api/delivery/slots","POST",{pincode:info.pincode,date});
      setSlots(r);if(!r.length)setError("No delivery windows available for this date. Try another day.");
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  const max=info?.today&&info.maxAdvanceDays?new Date(Date.parse(info.today)+info.maxAdvanceDays*86400000).toISOString().slice(0,10):undefined;
  return <section className={"delivery-panel "+(compact?"compact":"")} id="delivery">
    <div className="delivery-heading"><span className="delivery-icon">⌖</span><div><h3>Check delivery availability</h3><p>Choose a pincode, date and delivery window.</p></div></div>
    {selected&&<div className="selected-delivery" role="status"><span>✓ Selected: {selected.pincode} · {istDate(selected.date)} · {selected.slot.label}</span><button className="text-button" onClick={()=>setDelivery(null)}>Clear</button></div>}
    <form className="delivery-form" onSubmit={e=>{e.preventDefault();void check();}}>
      <label><span>Pincode</span><input inputMode="numeric" autoComplete="postal-code" pattern="[1-9][0-9]{5}" maxLength={6} required value={activePincode} placeholder="e.g. 500001" onChange={e=>{setPincode(e.target.value);setInfo(null);setSlots([]);}}/></label>
      <button className="button secondary" disabled={busy||!/^\d{6}$/.test(activePincode)}>Check</button>
    </form>
    {info?.serviceable&&<div className="slot-stage"><p className="serviceable">✓ {info.locality}, {info.zone} · Delivery from {money(info.fee||"0")} (before GST)</p><form className="delivery-form" onSubmit={e=>{e.preventDefault();void findSlots();}}><label><span>Delivery date (IST)</span><input required type="date" min={info.today} max={max} value={date} onChange={e=>{setDate(e.target.value);setSlots([]);}}/></label><button type="submit" className="button secondary" disabled={busy||!date}>Find slots</button></form></div>}
    {slots.length>0&&<div className="slots" role="group" aria-label="Delivery slots">{slots.map(slot=><button type="button" key={slot.id} aria-pressed={selected?.slot.id===slot.id} className={"slot "+(selected?.slot.id===slot.id?"chosen":"")} onClick={()=>{setDelivery({pincode:info!.pincode,date,slot});setError("");}}><strong>{slot.label}</strong><span>{slot.startTime.slice(0,5)} – {slot.endTime.slice(0,5)} · {slot.available} available</span></button>)}</div>}
    {busy&&<p role="status" className="small muted">Checking availability…</p>}{error&&<Notice message={error}/>}
  </section>;
}
