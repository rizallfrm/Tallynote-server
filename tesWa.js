import "dotenv/config";

const [pengirim, ...kata] = process.argv.slice(2);
if (!pengirim || !kata.length) {
  console.log('Cara pakai: node tesWa.js 6285137411338 "/tally help"');
  process.exit(1);
}

const url = `http://127.0.0.1:${process.env.PORT || 5000}/api/webhooks/fonnte/${process.env.WA_WEBHOOK_SECRET}`;
const res = await fetch(url, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ device: "tes-lokal", sender: pengirim, message: kata.join(" "), timestamp: Date.now() }),
});
console.log(res.status, await res.text());