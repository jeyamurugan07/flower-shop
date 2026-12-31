// Optional real Chromium exercise. Invoked only by the marked disposable runner.
// npm install --no-save --package-lock=false playwright && npx playwright install chromium
import assert from "node:assert/strict";
export async function browserJourney({base,date,adminEmail,adminPassword}){
  let chromium;try{({chromium}=await import("playwright"));}catch{throw new Error("Optional browser check needs Playwright: npm install --no-save --package-lock=false playwright");}
  const browser=await chromium.launch({headless:true});
  try{
    const context=await browser.newContext({viewport:{width:1280,height:900}}),page=await context.newPage();
    const errors=[];page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(20000);
    await page.goto(base+"/products/classic-red-roses");
    await page.getByRole("heading",{name:"Classic Red Roses",exact:true}).waitFor();
    await page.getByPlaceholder("Write something lovely…").fill("Phase6 browser gift");
    await page.getByRole("button",{name:/Add to bag/}).click();
    await page.getByRole("link",{name:/View bag/}).click();
    await page.getByPlaceholder("e.g. 500001").fill("500001");
    await page.getByRole("button",{name:"Check",exact:true}).click();
    await page.locator('input[type="date"]').fill(date);
    await page.getByRole("button",{name:"Find slots"}).click();
    await page.getByRole("group",{name:"Delivery slots"}).getByRole("button").first().click();
    await page.getByRole("link",{name:/Proceed to checkout/}).click();
    for(const [name,value] of Object.entries({customerName:"Browser Customer",customerPhone:"9876543210",recipientName:"Browser Recipient",recipientPhone:"9876543211",addressLine1:"Disposable browser test",city:"Hyderabad",state:"Telangana"})){
      await page.locator(`input[name="${name}"]`).fill(value);
    }
    await page.getByRole("radio",{name:"Cash on delivery"}).check();
    await page.getByRole("checkbox",{name:/I confirm the total/}).check();
    await page.getByRole("button",{name:/Place COD order/}).click();
    await page.waitForURL("**/confirmation");
    await page.getByRole("heading",{name:"Thank you for your order!"}).waitFor();
    const token=await page.locator(".tracking-code code").innerText();
    const orderId=(await page.locator(".confirmation-card .eyebrow").innerText()).match(/#(\d+)/)?.[1];assert.ok(orderId);
    await page.locator(".confirmation-card").getByRole("link",{name:/Track order/}).click();await page.getByLabel("Tracking code").fill(token);
    await page.getByRole("button",{name:/Track order/}).click();
    await page.getByRole("heading",{name:"Order #"+orderId}).waitFor();
    await page.goto(base+"/admin");await page.getByLabel("Email",{exact:true}).fill(adminEmail);await page.getByLabel("Password",{exact:true}).fill(adminPassword);
    await page.getByRole("button",{name:/Sign in/}).click();
    const order=page.getByRole("row").filter({has:page.getByRole("cell",{name:"#"+orderId,exact:true})});
    await order.getByRole("button",{name:/Details/}).click();
    await page.getByRole("button",{name:"Print gift note"}).waitFor();
    for(const label of ["Confirmed","Preparing","Packed","Out for delivery"]){await page.getByRole("button",{name:new RegExp("Mark "+label,"i")}).click();}
    await page.getByLabel("Cash collected from customer").check();await page.getByRole("button",{name:/Mark delivered/i}).click();
    await page.getByRole("dialog",{name:"Order detail"}).locator(".status-pill").filter({hasText:/Delivered/}).waitFor();
    await page.getByRole("button",{name:"Close order detail",exact:true}).click();
    await page.locator(".editor-overlay").waitFor({state:"hidden"});
    await page.getByRole("button",{name:"Sign out"}).click();
    await page.getByRole("heading",{name:"Admin sign in"}).waitFor();
    await page.goto(base+"/track");await page.getByLabel("Tracking code").fill(token);await page.getByRole("button",{name:/Track order/}).click();
    await page.locator(".tracking-panel .status-pill").waitFor();
    assert.equal(await page.locator(".tracking-panel .status-pill").innerText(),"Delivered");
    await page.setViewportSize({width:390,height:844});await page.goto(base+"/products");
    await page.locator(".product-card").first().waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),"Unexpected mobile horizontal scrolling");
    assert.deepEqual(errors,[],"Browser uncaught JavaScript errors");
    await context.close();
  }finally{await browser.close();}
}
