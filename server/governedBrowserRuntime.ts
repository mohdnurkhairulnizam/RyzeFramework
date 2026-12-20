import crypto from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, unlink, realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { getSqliteDatabase, getFileForUser, saveFileMetadata } from "./db";
import { getStoredFilePath, storagePut } from "./storage";
import { ENV } from "./_core/env";
import { GovernedCDPClient, type BrowserWebSocketFactory } from "./governedBrowserCDP";
import { SQLiteBrowserSessionStore, assertBrowserIdentifier, assertBrowserOwner, type BrowserSessionBinding, type BrowserSessionRecord, type BrowserActionRecord } from "./governedBrowserStore";
import { assertBrowserSafePath, assertPublicBrowserDestination, browserActionDigest, browserDigest, validateBrowserUrl, containsBrowserCredentialText, sanitizeBrowserUrlForDisplay, type BrowserUrlPolicy, type BrowserActionKind } from "./governedBrowserPolicy";
import { createBrowserProfileLayout, launchGovernedBrowser, createBrowserProcessAdapter, reconcileBrowserOrphans, type BrowserProcess, type BrowserProcessAdapter } from "./governedBrowserLauncher";
export const BROWSER_PAGE_MAX_CHARS = 12_000;
export const BROWSER_SCREENSHOT_MAX_BYTES = 5*1024*1024;
export const BROWSER_DOWNLOAD_MAX_BYTES = 5*1024*1024;
export const BROWSER_IDLE_TIMEOUT_MS = 10*60_000;
export const BROWSER_TOOL_NAMES = ["ryze_browser_status","ryze_browser_open_session","ryze_browser_navigate","ryze_browser_tabs","ryze_browser_click","ryze_browser_type","ryze_browser_press_key","ryze_browser_scroll","ryze_browser_read_page","ryze_browser_screenshot","ryze_browser_download_status","ryze_browser_upload_file","ryze_browser_close_session","ryze_browser_prepare_action","ryze_browser_submit_form","ryze_browser_download_url"] as const;
export type BrowserToolName = typeof BROWSER_TOOL_NAMES[number];
export const browserToolRisk: Record<BrowserToolName, "L0_READ" | "L1_LOCAL_WRITE" | "L2_CONTROLLED_EXECUTION"> = {
  ryze_browser_status:"L0_READ",ryze_browser_open_session:"L1_LOCAL_WRITE",ryze_browser_navigate:"L1_LOCAL_WRITE",ryze_browser_tabs:"L0_READ",ryze_browser_click:"L2_CONTROLLED_EXECUTION",ryze_browser_type:"L1_LOCAL_WRITE",ryze_browser_press_key:"L2_CONTROLLED_EXECUTION",ryze_browser_scroll:"L1_LOCAL_WRITE",ryze_browser_read_page:"L0_READ",ryze_browser_screenshot:"L1_LOCAL_WRITE",ryze_browser_download_status:"L0_READ",ryze_browser_upload_file:"L2_CONTROLLED_EXECUTION",ryze_browser_close_session:"L1_LOCAL_WRITE",ryze_browser_prepare_action:"L0_READ",ryze_browser_submit_form:"L2_CONTROLLED_EXECUTION",ryze_browser_download_url:"L2_CONTROLLED_EXECUTION",
};
export type BrowserToolContext = { ownerId: number; ownerConfirmed: boolean; origin: { chatId: string; senderId: string } };
export type BrowserPageResult = { url: string; title: string; text: string; truncated: boolean };
export type BrowserDownloadRecord = { downloadId: string; suggestedFilename: string; url: string; state: "inProgress" | "completed" | "canceled" | "rejected"; path: string | null; size: number; sha256: string | null; fileId: string | null; reason: string | null };
export type BrowserFileAccess = {
  getInput: (ownerId: number, fileId: string) => Promise<{ path: string; originalName: string; mimeType: string; byteSize: number } | null>;
  saveOutput: (input: { ownerId: number; taskId: string; name: string; bytes: Buffer; mimeType: string }) => Promise<{ fileId: string; byteSize: number }>;
};
export const defaultBrowserFileAccess: BrowserFileAccess = {
  getInput: async (ownerId,fileId) => { const file = await getFileForUser(fileId,ownerId); if (!file || !["upload","generated","telegram"].includes(file.source)) return null; const stored = await getStoredFilePath(file.storageKey); return { path:stored,originalName:file.originalName,mimeType:file.mimeType,byteSize:file.byteSize }; },
  saveOutput: async input => { const { key } = await storagePut(`ryze/${input.ownerId}/generated/browser-${crypto.randomBytes(8).toString("hex")}-${input.name}`,input.bytes,input.mimeType); const stored = await readFile(await getStoredFilePath(key)); if (!stored.equals(input.bytes)) throw new Error("Browser file persistence read-back verification failed."); const row = await saveFileMetadata(input.ownerId,{ taskId:input.taskId,storageKey:key,originalName:input.name,mimeType:input.mimeType,byteSize:input.bytes.length,category:"documents",source:"generated",generatorLabel:"governed-browser-cdp" }); return { fileId:row.id,byteSize:row.byteSize }; },
};
export type BrowserRuntimeOptions = { sqlite?: import("better-sqlite3").Database; store?: SQLiteBrowserSessionStore; clientFactory?: BrowserWebSocketFactory; processAdapter?: BrowserProcessAdapter; discoverBrowser?: () => Promise<string | null>; launchBrowser?: typeof launchGovernedBrowser; fileAccess?: BrowserFileAccess; dataRoot?: string; urlPolicy?: BrowserUrlPolicy; idleTimeoutMs?: number; maxDownloadBytes?: number; now?: () => number; isolateExternalNetworkForTests?: boolean };
type TabInfo = { targetId: string; sessionId: string; title: string; url: string };
type Controller = { ownerId:number; browser: BrowserProcess; client: GovernedCDPClient; sessionId: string; targets: Map<string,TabInfo>; selected: string | null; queue: Promise<unknown>; abort: AbortController; operation: Promise<unknown> | null; downloads: Map<string,BrowserDownloadRecord>; downloadTasks: Promise<unknown>[]; approvedDownloadUntil: number };
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : "Browser operation failed."; }
function redactPageText(text: string): string { return text.replace(/(?:Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi,"[REDACTED]").replace(/(?:api[_ -]?key|password|secret|token)\s*[:=]\s*[^\s,;]{8,}/gi,"[REDACTED]"); }
function boundedUrl(value: string): string { try { return sanitizeBrowserUrlForDisplay(value); } catch { return "about:blank"; } }
async function delay(ms: number): Promise<void> { await new Promise(resolve => setTimeout(resolve,ms)); }
function runtimeResult(runtime: any) { if (runtime.exceptionDetails) throw new Error("Page DOM operation failed or is not permitted."); return runtime.result; }
function byValue(runtime: any): any { const result = runtimeResult(runtime); if (result.value !== undefined) return result.value; if (result.unserializableValue === "undefined") return undefined; if (result.description) throw new Error("Page DOM operation returned an invalid value."); return undefined; }
const safeMime = (filename: string): string | null => {
  const ext = path.extname(filename).toLowerCase();
  return ({ ".txt":"text/plain",".md":"text/markdown",".csv":"text/csv",".json":"application/json",".pdf":"application/pdf",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg" } as Record<string,string>)[ext] ?? null;
};
function validateFileBytes(bytes: Buffer,mime: string): void {
  if (!bytes.length || bytes.length > 5*1024*1024) throw new Error("Browser file exceeds the Ryze file-store limit.");
  if (mime === "image/png" && !bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error("Browser download is not a valid PNG.");
  if (mime === "image/jpeg" && !bytes.subarray(0,3).equals(Buffer.from([255,216,255]))) throw new Error("Browser download is not a valid JPEG.");
  if (mime === "application/pdf" && bytes.subarray(0,5).toString("ascii") !== "%PDF-") throw new Error("Browser download is not a valid PDF.");
  if (mime.startsWith("text/") || mime === "application/json") { const text = new TextDecoder("utf-8",{fatal:true}).decode(bytes); if (text.includes("\0")) throw new Error("Browser download contains binary data."); if (mime === "application/json") JSON.parse(text); }
}
export class GovernedBrowserRuntime {
  store: SQLiteBrowserSessionStore;
  private readonly controllers = new Map<string,Controller>();
  private readonly owned = new Set<string>();
  private readonly fileAccess: BrowserFileAccess;
  private initialization: Promise<void> | null = null;
  private readonly discover: () => Promise<string | null>;
  private readonly launch: typeof launchGovernedBrowser;
  private readonly adapter: BrowserProcessAdapter;
  private readonly factory: BrowserWebSocketFactory | undefined;
  private readonly now: () => number;
  private readonly idleTimeoutMs: number;
  private readonly maxDownloadBytes: number;
  constructor(private readonly options: BrowserRuntimeOptions = {}) {
    this.store = options.store ?? (options.sqlite ? new SQLiteBrowserSessionStore(options.sqlite,1,options.now) : null as unknown as SQLiteBrowserSessionStore);
    this.fileAccess = options.fileAccess ?? defaultBrowserFileAccess; this.discover = options.discoverBrowser ?? (async () => (await import("./governedBrowserLauncher")).discoverBrowserBinary()); this.launch = options.launchBrowser ?? launchGovernedBrowser; this.adapter = options.processAdapter ?? createBrowserProcessAdapter(); this.factory = options.clientFactory; this.now = options.now ?? Date.now; this.idleTimeoutMs = Math.min(Math.max(options.idleTimeoutMs ?? BROWSER_IDLE_TIMEOUT_MS,60_000),60*60_000); this.maxDownloadBytes = Math.min(options.maxDownloadBytes ?? BROWSER_DOWNLOAD_MAX_BYTES,BROWSER_DOWNLOAD_MAX_BYTES);
  }
  async initialize(): Promise<void> { if (!this.options.sqlite) (this.options as any).sqlite = await getSqliteDatabase(); if (!this.options.store) (this.options as any).store = new SQLiteBrowserSessionStore((this.options as any).sqlite,1,this.now); this.store = (this.options as any).store; this.initialization ??= (async () => { await reconcileBrowserOrphans({ records:this.rawActiveRecords(),adapter:this.adapter }); const owners = this.options.sqlite ? this.ownerIds(this.options.sqlite) : await this.databaseOwnerIds(); for (const ownerId of owners) await this.reconcile(ownerId); })(); await this.initialization; }
  private rawActiveRecords(): BrowserSessionRecord[] { if (!this.options.sqlite) return []; return this.options.sqlite.prepare("SELECT sessionId,ownerId,state,profileDir,pid,processIdentity FROM ryze_browser_sessions WHERE state IN ('CREATED','RUNNING') ORDER BY updatedAt DESC LIMIT 20").all() as BrowserSessionRecord[]; }
  private ownerIds(sqlite: import("better-sqlite3").Database): number[] { return (sqlite.prepare("SELECT DISTINCT ownerId FROM ryze_browser_sessions ORDER BY ownerId LIMIT 100").all() as Array<{ ownerId:number }>).map(row => row.ownerId); }
  private async databaseOwnerIds(): Promise<number[]> { return this.ownerIds(await getSqliteDatabase()); }
  private async ready() { await this.initialize(); }
  async getStore(): Promise<SQLiteBrowserSessionStore> { await this.ready(); return this.store; }
  private controller(session: BrowserSessionRecord): Controller { const controller = this.controllers.get(session.sessionId); if (!controller) throw new Error("Browser process is unavailable; close and create a new task/session."); return controller; }
  async status(ownerId: number) { assertBrowserOwner(ownerId); await this.ready(); await this.checkIdle(); const executable = await this.discover(); const sessions = this.store.list(ownerId); return { browserAvailable:Boolean(executable), executableFound:Boolean(executable), activeSessions:sessions.filter(row => row.state==="RUNNING"||row.state==="CREATED").length, sessions:sessions.map(this.sessionView), approvalGating:true, desktopAutomation:"unavailable" as const }; }
  private sessionView(row: BrowserSessionRecord) { return { sessionId:row.sessionId,taskId:row.taskId,state:row.state,url:boundedUrl(row.currentUrl),pid:row.pid,lastActivityAt:row.lastActivityAt,status:row.status }; }
  async openSession(input: BrowserSessionBinding & { visible?: boolean }) {
    await this.ready(); await this.checkIdle(); assertBrowserOwner(input.ownerId); const executable = await this.discover(); if (!executable) throw new Error("No Microsoft Edge or Chromium-family browser executable was found. Install Edge/Chrome or configure RYZE_BROWSER_BINARY.");
    const existing = this.store.getForTask(input.ownerId,input.taskId); if (existing && (existing.chatId!==input.chatId || existing.senderId!==input.senderId)) throw new Error("Browser task belongs to a different owner chat/sender.");
    if (existing && !["CREATED","RUNNING"].includes(existing.state)) throw new Error("This owner/task already has a terminal browser session; use a new task to reopen.");
    if (existing && this.controllers.has(existing.sessionId)) return this.sessionView(existing);
    const layout = this.options.dataRoot ? createBrowserProfileLayout(input.ownerId,input.taskId,{ ...process.env,LOCALAPPDATA:this.options.dataRoot },this.options.dataRoot) : createBrowserProfileLayout(input.ownerId,input.taskId);
    const session = this.store.create({ ...input,profileDir:layout.profileDir,downloadDir:layout.downloadDir,visible:input.visible??false });
    if (this.controllers.has(session.sessionId)) return this.sessionView(session);
    let browser: BrowserProcess & { cdpUrl:string } | undefined; let client: GovernedCDPClient | undefined;
    try {
      browser = await this.launch({ layout,visible:input.visible??false,timeoutMs:15000,adapter:this.adapter,isolateExternalNetworkForTests:this.options.isolateExternalNetworkForTests }); this.owned.add(session.sessionId);
      this.store.update(input.ownerId,session.sessionId,{ pid:browser.pid,processIdentity:browser.processIdentity,executable:browser.executable,status:"Browser process verified; connecting to loopback CDP." });
      client = new GovernedCDPClient(browser.cdpUrl,this.factory,6000); await client.connect();
      const controller: Controller = { ownerId:input.ownerId,browser,client,sessionId:session.sessionId,targets:new Map(),selected:null,queue:Promise.resolve(),abort:new AbortController(),operation:null,downloads:new Map(),downloadTasks:[],approvedDownloadUntil:0 };
      await client.send("Browser.setDownloadBehavior",{ behavior:"allowAndName",downloadPath:session.downloadDir,eventsEnabled:true });
      client.on("Browser.downloadWillBegin",event => this.downloadBegin(controller,event.params));
      client.on("Browser.downloadProgress",event => { controller.downloadTasks.push(Promise.resolve(this.downloadProgress(controller,event.params)).catch(() => undefined)); });
      client.on("Target.targetDestroyed",event => { const targetId=String(event.params.targetId); controller.targets.delete(targetId); if (controller.selected===targetId) controller.selected=Array.from(controller.targets.keys())[0]??null; });
      client.on("Target.targetCreated",event => { const info=event.params.targetInfo as any; if (info?.type==="page" && !controller.targets.has(info.targetId)) controller.downloadTasks.push(Promise.resolve(this.attachTarget(controller,info.targetId)).catch(() => undefined)); });
      client.on("Page.javascriptDialogOpening",event => { void client!.send("Page.handleJavaScriptDialog",{accept:false},event.sessionId).catch(() => undefined); });
      controller.downloads = new Map(); await client.send("Target.setDiscoverTargets",{discover:true});
      const targets = await client.send<{ targetInfos:Array<{ targetId:string;type:string }> }>("Target.getTargets");
      for (const target of targets.targetInfos.filter(item => item.type==="page").slice(0,20)) await this.attachTarget(controller,target.targetId);
      if (!controller.targets.size) { const created=await client.send<{ targetId:string }>("Target.createTarget",{url:"about:blank"}); await this.attachTarget(controller,created.targetId); }
      this.controllers.set(session.sessionId,controller);
      const running=this.store.transition(input.ownerId,session.sessionId,"RUNNING","Headless/visible browser ready; approval gating enabled.");
      return this.sessionView(running);
    } catch (error) { client?.close(); if (browser) await this.adapter.stop(browser).catch(() => undefined); this.controllers.delete(session.sessionId); this.store.transition(input.ownerId,session.sessionId,"FAILED","Browser launch/CDP initialization failed.",errorMessage(error)); throw new Error("Browser session could not be started; the owned browser process was stopped."); }
  }
  private async attachTarget(controller: Controller,targetId: string) {
    if (controller.targets.has(targetId) || controller.targets.size>=20) return;
    const attached=await controller.client.send<{sessionId:string}>("Target.attachToTarget",{targetId,flatten:true});
    const sessionId=attached.sessionId; const info:TabInfo={ targetId,sessionId,title:"",url:"about:blank" };
    controller.targets.set(targetId,info); controller.selected ??= targetId;
    for (const domain of ["Page","Runtime","DOM"]) await controller.client.send(`${domain}.enable`,{},sessionId);
    await controller.client.send("Page.bringToFront",{},sessionId);
    const page=await this.readPageOn(controller,false); info.url=page.url; info.title=page.title;
    this.store.update(controller.ownerId,controller.sessionId,{ targetId:controller.selected,currentUrl:page.url });
  }
  private ownerId(controller: Controller): number { return controller.ownerId; }
  private selected(controller: Controller): TabInfo { const tab=controller.targets.get(controller.selected??""); if (!tab) throw new Error("Browser has no selected page; open a new session."); return tab; }
  private async assertCurrentUrl(controller: Controller,url: string) { validateBrowserUrl(url,this.options.urlPolicy); if (!url.startsWith("about:") && url!=="about:blank") await assertPublicBrowserDestination(url,this.options.urlPolicy); this.store.update(this.ownerId(controller),controller.sessionId,{currentUrl:boundedUrl(url)}); }
  private async withSession<T>(ctx: BrowserToolContext,sessionId: string,fn: (controller: Controller,row: BrowserSessionRecord)=>Promise<T>): Promise<T> {
    await this.ready(); await this.checkIdle(); assertBrowserIdentifier(sessionId,"session");
    const row=this.store.assertBinding(ctx.ownerId,sessionId,{chatId:ctx.origin.chatId,senderId:ctx.origin.senderId}); if (row.state!=="RUNNING") throw new Error("Browser session is not RUNNING."); const controller=this.controller(row);
    const operation=controller.queue.then(async () => { if (controller.abort.signal.aborted || this.store.get(ctx.ownerId,sessionId).state!=="RUNNING") throw new Error("Browser operation was cancelled."); return fn(controller,this.store.get(ctx.ownerId,sessionId)); });
    controller.queue=operation.catch(() => undefined);
    try { const result=await operation; if (this.now()-row.lastActivityAt>=0) this.store.update(ctx.ownerId,sessionId,{}); return result; } catch(error) { if (errorMessage(error).includes("destination") || errorMessage(error).includes("Private, loopback") || errorMessage(error).includes("origin allowlist") || errorMessage(error).includes("HTTPS")) { await this.closeSession(ctx.ownerId,sessionId,"Navigation policy denied a page; browser closed safely."); } throw error; }
  }
  async navigate(ctx: BrowserToolContext,sessionId: string,rawUrl: string) { const url=rawUrl==="about:blank"?new URL(rawUrl):await assertPublicBrowserDestination(rawUrl,this.options.urlPolicy); return this.withSession(ctx,sessionId,async controller => { const tab=this.selected(controller); const result=await controller.client.send<{errorText?:string;isDownload?:boolean}>("Page.navigate",{url:url.toString()},tab.sessionId); if (result.errorText) throw new Error("Browser navigation failed."); if (result.isDownload) { await this.denyUnexpectedDownloads(controller); throw new Error("Navigation started an unexpected download; use the approved download tool."); } await this.settle(controller,tab.sessionId); return this.readPageOn(controller,true); }); }
  async tabs(ctx: BrowserToolContext,sessionId: string,input: { action:"list"|"select"|"close"; targetId?:string }) { return this.withSession(ctx,sessionId,async controller => { if (input.action==="list") return { tabs:Array.from(controller.targets.values()).map(tab=>({ ...tab,selected:tab.targetId===controller.selected })) }; const target=controller.targets.get(input.targetId??""); if (!target) throw new Error("Browser tab was not found."); if (input.action==="select") { controller.selected=target.targetId; await controller.client.send("Page.bringToFront",{},target.sessionId); const page=await this.readPageOn(controller,false); this.store.update(ctx.ownerId,sessionId,{targetId:target.targetId,currentUrl:page.url}); return { selected:target.targetId,url:page.url,title:page.title }; } if (controller.targets.size===1) { const created=await controller.client.send<{targetId:string}>("Target.createTarget",{url:"about:blank"}); await this.attachTarget(controller,created.targetId); } await controller.client.send("Target.closeTarget",{targetId:target.targetId}); controller.targets.delete(target.targetId); if (controller.selected===target.targetId) controller.selected=Array.from(controller.targets.keys())[0]??null; this.store.update(ctx.ownerId,sessionId,{targetId:controller.selected}); return { closed:target.targetId,tabs:controller.targets.size }; }); }
  async type(ctx: BrowserToolContext,sessionId: string,selector: string,text: string,clear=false) {
    if (containsBrowserCredentialText(text)) throw new Error("Credentials/tokens must be entered by the owner in the visible browser, not supplied as tool input.");
    if (text.length>4000 || /[\r\n]/.test(text) || text.includes("\0")) throw new Error("Browser typed text must be a single line no longer than 4000 characters.");
    return this.withSession(ctx,sessionId,async controller => {
      await this.assertInteractivePage(controller);
      const ready=await this.elementCall(controller,selector,`function(clear){const input=this.ownerDocument?.defaultView?.HTMLInputElement;const area=this.ownerDocument?.defaultView?.HTMLTextAreaElement;const isInput=Boolean(input?.prototype.isPrototypeOf(this));const isArea=Boolean(area?.prototype.isPrototypeOf(this));if(!(isInput||isArea||this.isContentEditable))return false;if(this.disabled||this.readOnly)return false;if(isInput&&['password','file','hidden'].includes(this.type))return false;this.focus();if(clear){if(isInput||isArea){const setter=Object.getOwnPropertyDescriptor(isInput?input.prototype:area.prototype,'value')?.set;setter?.call(this,'');this.dispatchEvent(new Event('input',{bubbles:true}));}else{this.textContent='';}}if(isInput||isArea){this.setSelectionRange(this.value.length,this.value.length);}else{const range=document.createRange();range.selectNodeContents(this);range.collapse(false);const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);}return true;}`, [{value:clear}],true);
      if(!ready) throw new Error("Browser text field is not editable or is a password/file field.");
      await controller.client.send("Input.insertText",{text},this.selected(controller).sessionId);
      return {typed:true,characters:text.length};
    });
  }
  async pressKey(ctx: BrowserToolContext,sessionId: string,key: string,approvalDigest: string) { return this.withAction(ctx,sessionId,"press_key",{key},{key},async (controller,action) => { const keys:Record<string,{code:string;key:string;codeValue:number}>= { Enter:{key:"Enter",code:"Enter",codeValue:13},Tab:{key:"Tab",code:"Tab",codeValue:9},Escape:{key:"Escape",code:"Escape",codeValue:27},Backspace:{key:"Backspace",code:"Backspace",codeValue:8},ArrowDown:{key:"ArrowDown",code:"ArrowDown",codeValue:40},ArrowUp:{key:"ArrowUp",code:"ArrowUp",codeValue:38},PageDown:{key:"PageDown",code:"PageDown",codeValue:34},PageUp:{key:"PageUp",code:"PageUp",codeValue:33},Space:{key:" ",code:"Space",codeValue:32} }; const mapped=keys[key]; if (!mapped) throw new Error("Browser key is not allowlisted."); const tab=this.selected(controller); for (const type of ["keyDown","keyUp"]) await controller.client.send("Input.dispatchKeyEvent",{type,key:mapped.key,code:mapped.code,windowsVirtualKeyCode:mapped.codeValue,nativeVirtualKeyCode:mapped.codeValue,text:type==="keyDown"&&key!=="Enter"?mapped.key:""},tab.sessionId); await this.settle(controller,tab.sessionId); return {actionId:action.actionId,key,pressed:true,...await this.readPageOn(controller,true)}; },approvalDigest); }
  async scroll(ctx: BrowserToolContext,sessionId: string,dx: number,dy: number) { if (![dx,dy].every(value=>Number.isInteger(value)&&Math.abs(value)<=5000)) throw new Error("Browser scroll delta must be bounded integers."); return this.withSession(ctx,sessionId,async controller => { const tab=this.selected(controller); await byValue(await controller.client.send("Runtime.evaluate",{expression:`window.scrollBy(${dx},${dy});({x:window.scrollX,y:window.scrollY})`,returnByValue:true},tab.sessionId)); return {scrolled:true}; }); }
  async readPage(ctx: BrowserToolContext,sessionId: string,maxChars=8000) { if (!Number.isInteger(maxChars)||maxChars<100||maxChars>BROWSER_PAGE_MAX_CHARS) throw new Error("Page text limit must be between 100 and 12000 characters."); return this.withSession(ctx,sessionId,controller=>this.readPageOn(controller,true,maxChars)); }
  validateNavigationInput(rawUrl: string): URL { return rawUrl==="about:blank" ? new URL(rawUrl) : validateBrowserUrl(rawUrl,this.options.urlPolicy); }
  private async assertInteractivePage(controller: Controller): Promise<void> {
    const expression = `Boolean(document.querySelector('iframe[src*="recaptcha"],iframe[src*="hcaptcha"],.g-recaptcha,.h-captcha,[data-sitekey],input[autocomplete="one-time-code"],input[name*="otp" i],input[name*="mfa" i],input[name*="verification-code" i]')) || /(?:captcha|verify (?:that )?you are human|two-factor authentication|multi-factor authentication|authenticator (?:app|code))/i.test((document.title||'')+' '+((document.body?.innerText||document.documentElement?.innerText||'').slice(0,4000)))`;
    const challenge = byValue(await controller.client.send("Runtime.evaluate",{expression,returnByValue:true},this.selected(controller).sessionId));
    if (challenge) throw new Error("Browser CAPTCHA/MFA challenge detected; interaction stopped for the owner. No challenge bypass was attempted.");
  }
  private async readPageOn(controller: Controller,enforcePolicy=true,maxChars=8000):Promise<BrowserPageResult> { const tab=this.selected(controller); await this.assertInteractivePage(controller); const page=byValue(await controller.client.send("Runtime.evaluate",{expression:`({url:location.href,title:document.title||'',text:(document.body?.innerText||document.documentElement?.innerText||'').slice(0,${maxChars+1})})`,returnByValue:true},tab.sessionId)); if (!page || typeof page.url!=="string" || typeof page.text!=="string") throw new Error("Browser returned an invalid page snapshot."); if (enforcePolicy && page.url!=="about:blank") await this.assertCurrentUrl(controller,page.url); tab.url=boundedUrl(page.url); tab.title=String(page.title??"").slice(0,500); const text=redactPageText(page.text).slice(0,maxChars); this.store.update(this.ownerId(controller),controller.sessionId,{currentUrl:tab.url,targetId:tab.targetId}); return {url:tab.url,title:tab.title,text,truncated:page.text.length>maxChars}; }
  private async settle(controller: Controller,sessionId:string,timeout=6000) { const deadline=Date.now()+timeout; let ready=false; while(Date.now()<deadline) { if(controller.abort.signal.aborted) throw new Error("Browser operation was cancelled."); try { ready=Boolean(byValue(await controller.client.send("Runtime.evaluate",{expression:"document.readyState==='complete'",returnByValue:true},sessionId))); if(ready){await delay(60);break;} } catch { /* navigation destroyed the previous execution context; poll the new one */ } await delay(75); } if(!ready) throw new Error("Browser page did not finish loading within its bounded timeout."); await this.readPageOn(controller,true); }
  private async elementCall(controller: Controller,selector: string,fn: string,args: Array<Record<string,unknown>>,returnByValue=true) {
    if (!selector || selector.length>240 || /[\0\r\n]/.test(selector)) throw new Error("Browser selector is invalid.");
    if (!fn.startsWith("function(") || fn.length>4096) throw new Error("Browser DOM helper exceeds bounds.");
    const expression=`((${fn}).apply(document.querySelector(${JSON.stringify(selector)}),${JSON.stringify(args.map(argument=>argument.value))}))`;
    const result=runtimeResult(await controller.client.send("Runtime.evaluate",{expression,returnByValue,bypassCSP:true,awaitPromise:false},this.selected(controller).sessionId));
    return returnByValue ? result.value : result.objectId;
  }
  private async actionPayload(controller: Controller,kind: BrowserActionKind,payload: unknown) { const tab=this.selected(controller); const page=await this.readPageOn(controller,true); return {ownerId:this.ownerId(controller),sessionId:controller.sessionId,kind,payload,origin:page.url.startsWith("about:")?"null":new URL(page.url).origin,targetId:tab.targetId}; }
  async prepareAction(ctx: BrowserToolContext,sessionId:string,kind:BrowserActionKind,payload:unknown,summary:Record<string,unknown>) { return this.withSession(ctx,sessionId,async controller => { const bound=await this.actionPayload(controller,kind,payload); const actionDigest=browserActionDigest(bound); const action=this.store.prepareAction({ownerId:ctx.ownerId,sessionId,kind,actionDigest,payload,summary}); return {actionId:action.actionId,actionDigest:action.actionDigest,kind,expiresAt:action.expiresAt,state:action.state,requiresOwnerConfirmation:true,note:"Prepare only. Owner dashboard approval of the exact execution tool/input is required; Telegram cannot approve browser actions. Reuse the same action input and digest."}; }); }
  private async withAction<T extends Record<string,unknown>>(ctx:BrowserToolContext,sessionId:string,kind:BrowserActionKind,payload:unknown,summary:Record<string,unknown>,execute:(controller:Controller,action:BrowserActionRecord)=>Promise<T>,providedDigest:string) {
    return this.withSession(ctx,sessionId,async controller => {
      const bound=await this.actionPayload(controller,kind,payload); const actionDigest=browserActionDigest(bound);
      if (providedDigest!==actionDigest) throw new Error("Browser action approval digest does not match the current exact action/page/target; prepare again.");
      const claim=this.store.claimAction({ownerId:ctx.ownerId,sessionId,kind,payload,ownerConfirmed:ctx.ownerConfirmed,actionDigest});
      if(claim.state==="ALREADY_SUCCEEDED") return {...claim.result,alreadySucceeded:true} as unknown as T;
      const action=this.store.getAction(ctx.ownerId,this.store.prepareAction({ownerId:ctx.ownerId,sessionId,kind,actionDigest,payload,summary}).actionId);
      controller.approvedDownloadUntil=this.now()+10000;
      try { const result=await execute(controller,action); await Promise.all(controller.downloadTasks.splice(0)); this.store.finishAction(ctx.ownerId,action.actionId,result); return {...result,actionId:action.actionId,alreadySucceeded:false}; } catch(error) { await this.denyUnexpectedDownloads(controller); this.store.finishAction(ctx.ownerId,action.actionId,null,errorMessage(error)); throw error; }
    });
  }
  async click(ctx:BrowserToolContext,sessionId:string,selector:string,approvalDigest:string) {
    return this.withAction(ctx,sessionId,"click",{selector}, {selector}, async controller => {
      const descriptor=await this.elementCall(controller,selector,`function(){if(!this.ownerDocument?.defaultView?.Element?.prototype.isPrototypeOf(this))return null;return {tag:this.tagName.toLowerCase(),type:(this.getAttribute('type')||'').toLowerCase(),form:Boolean(this.form)};}`,[],true) as any;
      if(!descriptor) throw new Error("Browser click target is not an element.");
      const clicked=await this.elementCall(controller,selector,`function(){if(!this.ownerDocument?.defaultView?.HTMLElement?.prototype.isPrototypeOf(this))return false;if(this.tagName.toLowerCase()==='button'&&this.disabled)return false;this.scrollIntoView({block:'center',inline:'center'});this.click();return true;}`,[],true); if(!clicked) throw new Error("Browser element cannot be clicked.");
      await delay(80); await this.settle(controller,this.selected(controller).sessionId); return {clicked:selector.slice(0,120),control:{tag:descriptor.tag,type:descriptor.type,form:descriptor.form},...await this.readPageOn(controller,true)};
    },approvalDigest);
  }
  async submitForm(ctx:BrowserToolContext,sessionId:string,selector:string,approvalDigest:string) {
    return this.withAction(ctx,sessionId,"submit_form",{selector},{selector},async controller => { await this.elementCall(controller,selector,`function(){if(!this.ownerDocument?.defaultView?.HTMLFormElement?.prototype.isPrototypeOf(this)||this.method.toLowerCase()!=='post')return false;if(this.requestSubmit){this.requestSubmit();}else{this.submit();}return true;}`,[],true); await delay(100); await this.settle(controller,this.selected(controller).sessionId); return {submitted:selector.slice(0,120),...await this.readPageOn(controller,true)};},approvalDigest);
  }
  async screenshot(ctx:BrowserToolContext,sessionId:string) { return this.withSession(ctx,sessionId,async controller => { const row=this.store.get(ctx.ownerId,sessionId); if(row.screenshotFileId) return {fileId:row.screenshotFileId,reused:true}; const tab=this.selected(controller); await this.readPageOn(controller,true); const result=await controller.client.send<{data:string}>("Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:false},tab.sessionId); if(result.data.length>Math.ceil(BROWSER_SCREENSHOT_MAX_BYTES*4/3)) throw new Error("Browser screenshot exceeded the Ryze file-store limit."); const bytes=Buffer.from(result.data,"base64"); validateFileBytes(bytes,"image/png"); const saved=await this.fileAccess.saveOutput({ownerId:ctx.ownerId,taskId:row.taskId,name:`browser-${sessionId.slice(8)}.png`,bytes,mimeType:"image/png"}); this.store.update(ctx.ownerId,sessionId,{screenshotFileId:saved.fileId}); return {fileId:saved.fileId,byteSize:saved.byteSize,reused:false}; }); }
  private downloadBegin(controller:Controller,params:Record<string,unknown>) {
    if(controller.downloads.size>=20) return;
    const downloadId=String(params.guid??""); const suggestedFilename=String(params.suggestedFilename??"download.bin").replace(/[^A-Za-z0-9._-]/g,"_").slice(0,120)||"download.bin";
    const record:BrowserDownloadRecord={downloadId,suggestedFilename,url:boundedUrl(String(params.url??"")),state:"inProgress",path:null,size:0,sha256:null,fileId:null,reason:null}; controller.downloads.set(downloadId,record);
    if(!controller.approvedDownloadUntil||controller.approvedDownloadUntil<this.now()||!safeMime(suggestedFilename)||!record.url.startsWith("https:")&&!record.url.startsWith("http://127.0.0.1:")&&!record.url.startsWith("http://localhost:")) { record.state="rejected"; record.reason="Download has no approved action or is not an allowed public HTTPS/test-loopback safe file type."; }
  }
  private async downloadProgress(controller:Controller,params:Record<string,unknown>) {
    const record=controller.downloads.get(String(params.guid)); if(!record) return; const size=Number(params.receivedBytes??params.totalBytes??0); record.size=Number.isFinite(size)?Math.max(0,Math.min(size,this.maxDownloadBytes+1)):0;
    if(size>this.maxDownloadBytes) { record.state="rejected"; record.reason="Download exceeded bounded file-store size; it was not saved."; }
    if(params.state==="canceled") {record.state="canceled";record.reason="Browser download cancelled.";return;}
    if(params.state!=="completed") return;
    if(record.state==="rejected") { if(typeof params.filePath==="string") await unlink(params.filePath).catch(()=>undefined);return; }
    try { const dir=await realpath(this.store.get(this.ownerId(controller),controller.sessionId).downloadDir); const target=assertBrowserSafePath(await realpath(String(params.filePath??"")),dir); const stat=await lstat(target); if(!stat.isFile()||stat.isSymbolicLink()||stat.size>this.maxDownloadBytes) throw new Error("Downloaded file is not a bounded regular Ryze file."); const mime=safeMime(record.suggestedFilename); if(!mime) throw new Error("Downloaded file type is not supported."); const hash=crypto.createHash("sha256"); let bytes=Buffer.alloc(0); for await(const chunk of createReadStream(target)){const buffer=Buffer.from(chunk as Buffer);if(bytes.length+buffer.length>this.maxDownloadBytes)throw new Error("Downloaded file exceeded bounds.");hash.update(buffer);bytes=Buffer.concat([bytes,buffer]);} validateFileBytes(bytes,mime); const saved=await this.fileAccess.saveOutput({ownerId:this.ownerId(controller),taskId:this.store.get(this.ownerId(controller),controller.sessionId).taskId,name:record.suggestedFilename,bytes,mimeType:mime}); record.state="completed";record.path=target;record.size=bytes.length;record.sha256=hash.digest("hex");record.fileId=saved.fileId; } catch(error) { record.state="rejected";record.reason=errorMessage(error);if(typeof params.filePath==="string")await unlink(params.filePath).catch(()=>undefined); }
  }
  private async denyUnexpectedDownloads(controller:Controller) { controller.approvedDownloadUntil=0; controller.downloads.forEach(record => { if(!record.fileId){record.state="rejected";record.reason="Unconfirmed browser download denied; no file-store record created.";} }); }
  async downloadStatus(ctx:BrowserToolContext,sessionId:string) { return this.withSession(ctx,sessionId,async controller => { const deadline=this.now()+3000; while(controller.downloads.size&&Array.from(controller.downloads.values()).some(record=>record.state==="inProgress")&&this.now()<deadline){await Promise.all(controller.downloadTasks.splice(0));await delay(100);} await Promise.all(controller.downloadTasks.splice(0));return {downloads:Array.from(controller.downloads.values()).slice(-8).reverse()}; }); }
  async downloadUrl(ctx:BrowserToolContext,sessionId:string,url:string,approvalDigest:string) {
    const target=await assertPublicBrowserDestination(url,this.options.urlPolicy);return this.withAction(ctx,sessionId,"download_url",{url:target.toString()},{url:target.toString()},async controller=>{ const tab=this.selected(controller); const result=await controller.client.send<{errorText?:string;isDownload?:boolean}>("Page.navigate",{url:target.toString()},tab.sessionId);if(result.errorText&&!result.isDownload)throw new Error("Approved browser download navigation failed.");const deadline=this.now()+6000;while(this.now()<deadline&&!controller.downloads.size)await delay(100);if(!controller.downloads.size)throw new Error("Approved download URL did not produce a browser download.");await delay(150);await Promise.all(controller.downloadTasks.splice(0));return {downloads:Array.from(controller.downloads.values()).slice(-8)};},approvalDigest);
  }
  async uploadFile(ctx: BrowserToolContext,sessionId:string,selector:string,fileId:string,approvalDigest:string) {
    return this.withAction(ctx,sessionId,"upload_file",{selector,fileId},{selector,fileId},async controller=>{
      const file=await this.fileAccess.getInput(ctx.ownerId,fileId);if(!file)throw new Error("Browser upload file is not an authorized owner file.");
      const input=await this.elementCall(controller,selector,`function(){const input=this.ownerDocument?.defaultView?.HTMLInputElement;return Boolean(input?.prototype.isPrototypeOf(this)&&this.type==='file'&&!this.disabled);}`, [],true);
      if(!input)throw new Error("Browser upload selector must identify an enabled file input.");
      const tab=this.selected(controller);const doc=await controller.client.send<{root:{nodeId:number}}>("DOM.getDocument",{depth:0,pierce:false},tab.sessionId);const node=await controller.client.send<{nodeId:number}>("DOM.querySelector",{nodeId:doc.root.nodeId,selector},tab.sessionId);if(!node.nodeId)throw new Error("Browser upload file input was not found.");
      await controller.client.send("DOM.setFileInputFiles",{nodeId:node.nodeId,files:[file.path]},tab.sessionId);return {uploaded:file.originalName,fileId,byteSize:file.byteSize};
    },approvalDigest);
  }
  async closeSession(ownerId:number,sessionId:string,reason="Owner requested browser session close.") {
    assertBrowserIdentifier(sessionId,"session"); const row=this.store.get(ownerId,sessionId); const controller=this.controllers.get(sessionId);if(!controller)return {sessionId,state:this.store.get(ownerId,sessionId).state,closed:false};
    this.owned.delete(sessionId);controller.abort.abort();this.store.cancelPending(ownerId,sessionId);this.controllers.delete(sessionId);await Promise.all(controller.downloadTasks.splice(0));
    let stopped=true;try{await Promise.race([controller.queue,delay(3000)]);try { void controller.client.send("Browser.close").catch(()=>undefined); } catch { /* transport already closed */ } await delay(20);}catch{/* forced process cleanup follows */}finally{try{controller.client.close();}catch{/* process cleanup must still execute */}try{stopped=await this.adapter.stop(controller.browser);}catch{stopped=false;(await import("./governedBrowserLauncher")).recordBrowserCleanupFailure?.();}}
    if(!stopped&&this.store.get(ownerId,sessionId).state==="RUNNING")throw new Error("Verified browser process could not be confirmed stopped.");
    const closed=this.store.transition(ownerId,sessionId,"CLOSED",stopped?"Browser closed and verified stopped.":"Browser already stopped.",reason);return {sessionId,state:closed.state,closed:true};
  }
  async interruptSession(ownerId:number,sessionId:string) {const controller=this.controllers.get(sessionId);if(controller){this.owned.delete(sessionId);controller.abort.abort();this.controllers.delete(sessionId);controller.client.close();await this.adapter.stop(controller.browser);}const row=this.store.get(ownerId,sessionId);if(["CREATED","RUNNING"].includes(row.state))this.store.transition(ownerId,sessionId,"INTERRUPTED","Cancelled by owner through private Telegram.", "Owner cancellation; uncertain actions cannot be replayed.");return this.sessionView(this.store.get(ownerId,sessionId));}
  async reconcile(ownerId:number) {assertBrowserOwner(ownerId);const activeRows=this.store.list(ownerId).filter(row=>row.state==="RUNNING"||row.state==="CREATED");const orphans=activeRows.filter(row=>!this.owned.has(row.sessionId));await reconcileBrowserOrphans({records:orphans,adapter:this.adapter});for(const row of orphans){const controller=this.controllers.get(row.sessionId);if(controller){controller.abort.abort();controller.client.close();this.controllers.delete(row.sessionId);}}const interrupted=this.store.reconcile(ownerId);return {interrupted:interrupted.map(row=>row.sessionId)};}
  private async checkIdle() {const rows=this.options.sqlite?.prepare("SELECT * FROM ryze_browser_sessions WHERE state IN ('CREATED','RUNNING') AND lastActivityAt <= ? LIMIT 20").all(this.now()-this.idleTimeoutMs) as Array<Record<string,any>> ?? [];for(const row of rows){await this.closeSession(Number(row.ownerId),row.sessionId,"Browser idle timeout; process and pages closed.");}}
}
let defaultRuntime: GovernedBrowserRuntime | null = null;
export function getGovernedBrowserRuntime(): GovernedBrowserRuntime { defaultRuntime ??= new GovernedBrowserRuntime();return defaultRuntime; }
export async function initializeGovernedBrowserRuntime(): Promise<void>{await getGovernedBrowserRuntime().initialize();}
export async function reconcileGovernedBrowserStartup(ownerId:number){return getGovernedBrowserRuntime().reconcile(ownerId);}
export async function closeGovernedBrowserSession(ownerId:number,sessionId:string){return getGovernedBrowserRuntime().closeSession(ownerId,sessionId);}
export async function interruptGovernedBrowserSession(ownerId:number,sessionId:string){return getGovernedBrowserRuntime().interruptSession(ownerId,sessionId);}
