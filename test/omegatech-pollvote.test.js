import test from "node:test";
import assert from "node:assert/strict";
import { runPollVote, runReact } from "../commands/omegatech-tools.js";
const originalFetch = globalThis.fetch;
function ctx(args, replies=[]) { return { args, config:{prefix:"!"}, reply:async x=>replies.push(x), logger:{info(){},error(){}} }; }
test("reaction uses Aldo V2 endpoint, key headers and documented parameters", async()=>{
 let req; const replies=[];
 globalThis.fetch=async input=>{req=input; return new Response(JSON.stringify({success:true,message:"accepted"}),{status:200});};
 try {
  const r=await runReact(ctx("https://whatsapp.com/channel/CHANNEL/100 🔥 ❤️",replies));
  assert.equal(r.ok,true); const u=new URL(req);
  assert.equal(u.pathname,"/api/tools/rchv2"); assert.equal(u.searchParams.get("url"),"https://whatsapp.com/channel/CHANNEL/100");
  assert.equal(u.searchParams.get("reaction"),"🔥 ❤️"); assert.match(replies[0],/REACTION REQUEST SENT/);
 } finally { globalThis.fetch=originalFetch; }
});
test("poll vote uses Aldo endpoint and maps option to pesan", async()=>{
 let req; const replies=[];
 globalThis.fetch=async input=>{req=input; return new Response(JSON.stringify({ok:true,message:"accepted"}),{status:200});};
 try {
  const r=await runPollVote(ctx("https://whatsapp.com/channel/CHANNEL/100 2",replies));
  assert.equal(r.ok,true); const u=new URL(req);
  assert.equal(u.pathname,"/api/tools/vote"); assert.equal(u.searchParams.get("url"),"https://whatsapp.com/channel/CHANNEL/100");
  assert.equal(u.searchParams.get("pesan"),"2"); assert.equal(u.searchParams.has("number"),false);
  assert.match(replies[0],/POLL VOTE REQUEST SENT/);
 } finally { globalThis.fetch=originalFetch; }
});
test("both commands reject malformed links without contacting API", async()=>{
 let called=false; const replies=[]; globalThis.fetch=async()=>{called=true; throw new Error("unexpected");};
 try {
  assert.equal((await runReact(ctx("https://example.com/channel/X/1 🔥",replies))).ok,false);
  assert.equal((await runPollVote(ctx("https://example.com/channel/X/1 1",replies))).ok,false);
  assert.equal(called,false);
 } finally { globalThis.fetch=originalFetch; }
});
