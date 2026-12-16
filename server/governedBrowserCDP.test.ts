import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { GovernedCDPClient, BROWSER_CDP_MAX_FRAME_BYTES } from "./governedBrowserCDP";
const endpoints:Array<{destroy:()=>void}>=[];const servers:Server[]=[];const clients:GovernedCDPClient[]=[];
afterEach(async()=>{for(const client of clients)client.close();for(const endpoint of endpoints)endpoint.destroy();for(const server of servers)await new Promise<void>(resolve=>{server.closeAllConnections();server.close(()=>resolve());});clients.length=0;servers.length=0;});
function encodeFrame(payload: Buffer,opcode=1):Buffer {
  if(payload.length<126){return Buffer.concat([Buffer.from([0x80|opcode,payload.length]),payload]);}
  if(payload.length<65536){const header=Buffer.alloc(4);header[0]=0x80|opcode;header[1]=126;header.writeUInt16BE(payload.length,2);return Buffer.concat([header,payload]);}
  const header=Buffer.alloc(10);header[0]=0x80|opcode;header[1]=127;header.writeBigUInt64BE(BigInt(payload.length),2);return Buffer.concat([header,payload]);
}
async function fakeEndpoint(handler:(command:Record<string,any>,send:(value:unknown,opcode?:number)=>void)=>void) {
  const commands:Array<Record<string,any>>=[];let socket:Socket|undefined;const sockets=new Set<Socket>();
  const server=createServer();servers.push(server);
  server.on("upgrade",(request,incoming)=>{
    if(request.url!=="/devtools/browser/test"||request.headers.origin){incoming.destroy();return;}
    const key=request.headers["sec-websocket-key"];if(!key){incoming.destroy();return;}const accept=createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");incoming.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);socket=incoming;sockets.add(incoming);incoming.on("close",()=>sockets.delete(incoming));
    let buffer=Buffer.alloc(0);incoming.on("data",chunk=>{buffer=Buffer.concat([buffer,chunk]);while(buffer.length>=2){const first=buffer[0];const second=buffer[1];let length=second&0x7f;let offset=2;if(length===126){if(buffer.length<4)return;length=buffer.readUInt16BE(2);offset=4;}else if(length===127){if(buffer.length<10)return;length=Number(buffer.readBigUInt64BE(2));offset=10;}if(!(second&0x80)){incoming.destroy();return;}if(buffer.length<offset+4+length)return;const mask=buffer.subarray(offset,offset+4);offset+=4;const payload=Buffer.from(buffer.subarray(offset,offset+length));for(let i=0;i<payload.length;i++)payload[i]^=mask[i%4];buffer=buffer.subarray(offset+length);const opcode=first&0x0f;if(opcode===8)return;if(opcode===9){incoming.write(encodeFrame(payload,10));continue;}if(opcode!==1)continue;try{const command=JSON.parse(payload.toString());commands.push(command);handler(command,value=>incoming.write(encodeFrame(Buffer.from(JSON.stringify(value)),1)));}catch{incoming.destroy();}}});});
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));const address=server.address();if(!address||typeof address==="string")throw new Error("No test port");
  const endpoint={url:`ws://127.0.0.1:${address.port}/devtools/browser/test`,commands,close:()=>socket?.destroy(),destroy:()=>sockets.forEach(socket=>socket.destroy())};endpoints.push(endpoint);return endpoint;
}
async function rejects(operation:()=>Promise<unknown>,pattern:RegExp){let rejected=false;try{await operation();}catch(error){rejected=true;expect(String(error)).toMatch(pattern);}expect(rejected).toBe(true);}
describe("real Node WebSocket CDP client against fake endpoint", () => {
  it("connects, correlates session-scoped commands and survives out-of-order responses", async() => {
    const endpoint=await fakeEndpoint((command,send)=>setTimeout(()=>send({id:command.id,result:{method:command.method,echo:command.params},...(command.sessionId?{sessionId:command.sessionId}:{})}),command.params.delay??1));
    const client=new GovernedCDPClient(endpoint.url);clients.push(client);await client.connect();
    const [slow,fast]=await Promise.all([client.send("Runtime.evaluate",{value:1,delay:25},"session_A"),client.send("Runtime.evaluate",{value:2,delay:1},"session_B")]);expect(slow.echo.value).toBe(1);expect(fast.echo.value).toBe(2);expect(endpoint.commands[0].sessionId).toBe("session_A");expect(endpoint.commands[1].sessionId).toBe("session_B");client.close();try { client.send("Browser.getVersion"); throw new Error("Closed client unexpectedly accepted a call."); } catch(error) { expect(String(error)).toMatch(/not connected/); };
  });
  it("delivers events with session identity independently of method replies", async() => {
    const endpoint=await fakeEndpoint((command,send)=>{send({method:"Page.loadEventFired",params:{timestamp:1},sessionId:"session_1"});send({id:command.id,result:{}});});
    const client=new GovernedCDPClient(endpoint.url);clients.push(client);await client.connect();const events:any[]=[];const off=client.on("Page.loadEventFired",event=>events.push(event));await client.send("Page.enable",{},"session_1");expect(events).toEqual([{method:"Page.loadEventFired",params:{timestamp:1},sessionId:"session_1"}]);off();await client.send("Page.enable",{},"session_1");expect(events).toHaveLength(1);
  });
  it("bounds method timeout and cleans up pending callbacks", async()=>{const endpoint=await fakeEndpoint(()=>undefined);const client=new GovernedCDPClient(endpoint.url,undefined,40);clients.push(client);await client.connect();await rejects(()=>client.send("Browser.getVersion"),/timed out/);});
  it("rejects non-loopback URLs, invalid methods and oversized parameters", async()=>{const endpoint=await fakeEndpoint((command,send)=>send({id:command.id,result:{}}));expect(()=>new GovernedCDPClient("ws://example.com/devtools/browser/test")).toThrow(/loopback/);const client=new GovernedCDPClient(endpoint.url);clients.push(client);await client.connect();await rejects(()=>client.send("Bad"),/Invalid/);await rejects(()=>client.send("Browser.getVersion",{data:"x".repeat(7*1024*1024)}),/bounds/);});
  it("fails closed on malformed frames and rejects pending commands after close", async()=>{const endpoint=await fakeEndpoint((command,send)=>send({id:command.id,result:{}}));const client=new GovernedCDPClient(endpoint.url);clients.push(client);await client.connect();const pending=client.send("Browser.getVersion");endpoint.close();await rejects(()=>pending,/closed/);await rejects(()=>client.send("Browser.getVersion"),/not connected/);});
  it("rejects an oversized injected WebSocket frame without accepting subsequent replies", async()=>{
    let messageHandler:((event:{data:unknown})=>void)|null=null;let closed=false;
    const socket={onopen:null as any,onerror:null as any,onclose:null as any,onmessage:null as any,send:()=>undefined,close:()=>{closed=true;}};
    const client=new GovernedCDPClient("ws://127.0.0.1:1234/devtools/browser/test",()=>socket);clients.push(client);
    setTimeout(()=>socket.onopen!({}),0);await client.connect();messageHandler=socket.onmessage;
    expect(messageHandler).toBeTypeOf("function");messageHandler!({data:"x".repeat(BROWSER_CDP_MAX_FRAME_BYTES+1)});expect(closed).toBe(true);await rejects(()=>client.send("Browser.getVersion"),/not connected/);
  });
});
});
