import { closePool } from "../src/lib/db";
import { expirePendingOrders } from "../src/lib/orders";
async function main(){
  try { console.log(await expirePendingOrders(100)); }
  catch { console.error("Payment expiry job failed. Check the database connection.");process.exitCode=1; }
  finally { await closePool(); }
}
void main();
