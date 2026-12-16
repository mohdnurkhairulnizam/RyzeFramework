import { z } from "zod";
import type Database from "better-sqlite3";
import { OpenCodeToolRegistry } from "./openCodeToolPolicy";
import { ensureBrowserSchema, SQLiteBrowserSessionStore } from "./governedBrowserStore";
import { BROWSER_ACTION_ACTIONS, containsBrowserCredentialText, type BrowserActionKind } from "./governedBrowserPolicy";
import { BROWSER_TOOL_NAMES, browserToolRisk, getGovernedBrowserRuntime, type BrowserToolName, type BrowserToolContext } from "./governedBrowserRuntime";
import type { CapabilityEntry, CapabilityState } from "./capabilityInventory";
export { ensureBrowserSchema as ensureGovernedBrowserSchema } from "./governedBrowserStore";
export function ensureBrowserToolsSchema(sqlite: Database.Database): void { ensureBrowserSchema(sqlite); }
const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const sessionId = z.string().regex(/^[A-Za-z0-9_-]{8,100}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const selector = z.string().min(1).max(240).regex(/^[^\0\r\n]+$/);
function browserActionSchemas(validateUrl: (value:string)=>unknown): Record<BrowserActionKind, z.ZodType> {
  const validUrl = (value:string) => { try { validateUrl(value); return true; } catch { return false; } };
  return {
    click: z.object({ selector }).strict(), submit_form: z.object({ selector }).strict(), press_key: z.object({ key: z.string().max(40) }).strict(), upload_file: z.object({ selector, fileId:z.string().regex(/^file_[A-Za-z0-9_-]{14}$/) }).strict(), download_url: z.object({ url:z.string().max(2048).refine(validUrl,{message:"Browser destination failed URL policy."}) }).strict(),
  };
}
const download = z.object({ downloadId:z.string().max(200),suggestedFilename:z.string().max(120),url:z.string().max(2048),state:z.enum(["inProgress","completed","canceled","rejected"]),path:z.string().max(2000).nullable(),size:z.number().int().nonnegative(),sha256:z.string().max(64).nullable(),fileId:z.string().nullable(),reason:z.string().max(500).nullable() }).strict();
const session = z.object({ sessionId,taskId:z.string().max(100),state:z.enum(["CREATED","RUNNING","CLOSED","INTERRUPTED","FAILED"]),url:z.string().max(2048),pid:z.number().int().positive().nullable(),lastActivityAt:z.number(),status:z.string().max(500) }).strict();
const toolResult = z.object({
  sessionId:sessionId.optional(),taskId:id.optional(),state:z.string().max(30).optional(),url:z.string().max(2048).optional(),title:z.string().max(500).optional(),text:z.string().max(12000).optional(),truncated:z.boolean().optional(),typed:z.boolean().optional(),characters:z.number().int().nonnegative().optional(),scrolled:z.boolean().optional(),pressed:z.boolean().optional(),key:z.string().max(40).optional(),clicked:z.string().max(120).optional(),submitted:z.string().max(120).optional(),control:z.object({tag:z.string().max(30),type:z.string().max(30),form:z.boolean() }).strict().optional(),closed:z.union([z.boolean(),z.string().max(100)]).optional(),selected:z.string().max(100).optional(),tabs:z.array(z.object({targetId:z.string().max(100),sessionId:z.string().max(100),title:z.string().max(500),url:z.string().max(2048),selected:z.boolean() }).strict()).max(20).optional(),fileId:z.string().max(100).optional(),byteSize:z.number().int().positive().optional(),reused:z.boolean().optional(),uploaded:z.string().max(120).optional(),downloads:z.array(download).max(8).optional(),sessions:z.array(session).max(20).optional(),activeSessions:z.number().int().nonnegative().optional(),browserAvailable:z.boolean().optional(),executableFound:z.boolean().optional(),approvalGating:z.boolean().optional(),desktopAutomation:z.literal("unavailable").optional(),actionId:z.string().max(100).optional(),actionDigest:digest.optional(),kind:z.enum(BROWSER_ACTION_ACTIONS).optional(),expiresAt:z.number().int().positive().optional(),requiresOwnerConfirmation:z.boolean().optional(),alreadySucceeded:z.boolean().optional(),note:z.string().max(500).optional(),
}).strict();
const browserEvidence = { initialized:false, executableFound:null as boolean | null, realSessionTested:false, toolsRegistered:0 };
export function recordGovernedBrowserEvidence(input: { initialized?: boolean; executableFound?: boolean; realSessionTested?: boolean }) { if(input.initialized!==undefined)browserEvidence.initialized=input.initialized;if(input.executableFound!==undefined)browserEvidence.executableFound=input.executableFound;if(input.realSessionTested)browserEvidence.realSessionTested=true; }
export function inspectGovernedBrowserEvidence() { return { ...browserEvidence }; }
function ctx(context: Parameters<Parameters<OpenCodeToolRegistry["register"]>[0]["execute"]>[1]): BrowserToolContext {
  if(!context)throw new Error("Owner context is required.");
  return {ownerId:context.ownerId,ownerConfirmed:context.ownerConfirmed,origin:{chatId:context.origin.chatId??`owner-${context.ownerId}-dashboard`,senderId:context.origin.senderId??"owner"}};
}
/** All sensitive execution tools accept only a previously prepared, exact action digest. */
export function registerGovernedBrowserTools(registry: OpenCodeToolRegistry): void {
  const runtime = getGovernedBrowserRuntime();
  const validateUrl = (value:string) => runtime.validateNavigationInput(value);
  const validUrl = (value:string) => { try { validateUrl(value); return true; } catch { return false; } };
  const actionFields = browserActionSchemas(validateUrl);
  const actionInput = z.object({sessionId,kind:z.enum(BROWSER_ACTION_ACTIONS),payload:z.record(z.string(),z.unknown())}).strict().superRefine((value,ctx)=>{const checked=actionFields[value.kind].safeParse(value.payload);if(!checked.success)ctx.addIssue({code:z.ZodIssueCode.custom,message:"Browser action payload fields are invalid or not allowed."});});
  const definitions: Record<BrowserToolName, { schema: z.ZodType; description: string; execute:(input:any,c: BrowserToolContext)=>Promise<unknown>; timeoutMs:number }> = {
    ryze_browser_status: { schema:z.object({}).strict(),description:"Inspect owner-scoped browser executable and session runtime state; never reads browser credentials or page contents.",execute:async(_input,c)=>{const result=await runtime.status(c.ownerId);recordGovernedBrowserEvidence({initialized:true,executableFound:result.executableFound});return result;},timeoutMs:10000 },
    ryze_browser_open_session: { schema:z.object({taskId:id,visible:z.boolean().default(false)}).strict(),description:"Launch an owner/task Edge/Chrome profile; owner must verify robots/ToS permission. Owner types credentials/MFA in a visible browser; CAPTCHA/MFA is never bypassed.",execute:async(input,c)=>{const result=await runtime.openSession({ownerId:c.ownerId,taskId:input.taskId,chatId:c.origin.chatId,senderId:c.origin.senderId,visible:input.visible});recordGovernedBrowserEvidence({initialized:true,executableFound:true,realSessionTested:true});return result;},timeoutMs:30000 },
    ryze_browser_navigate: { schema:z.object({sessionId,url:z.string().max(2048).refine(validUrl,{message:"Browser destination failed URL policy."})}).strict(),description:"Navigate only an owner-allowlisted public HTTPS URL (about:blank allowed); no userinfo, other schemes, private/metadata destinations or unapproved downloads. Respect robots/ToS.",execute:async(input,c)=>runtime.navigate(c,input.sessionId,input.url),timeoutMs:25000 },
    ryze_browser_tabs: { schema:z.object({sessionId,action:z.enum(["list","select","close"]),targetId:z.string().max(100).optional() }).strict().superRefine((value,ctx)=>{if(value.action!=="list"&&!value.targetId)ctx.addIssue({code:z.ZodIssueCode.custom,message:"A targetId is required."});}),description:"List, select, or close a Chromium tab/window target; closing the final page creates a safe blank page first.",execute:async(input,c)=>runtime.tabs(c,input.sessionId,{action:input.action,targetId:input.targetId}),timeoutMs:10000 },
    ryze_browser_click: { schema:z.object({sessionId,selector,approvalDigest:digest}).strict(),description:"L2 approval-gated DOM click. Prepare the exact selector/current page/target with ryze_browser_prepare_action first; form submits, arbitrary side effects and popups require exact owner-confirmed digest.",execute:async(input,c)=>runtime.click(c,input.sessionId,input.selector,input.approvalDigest),timeoutMs:25000 },
    ryze_browser_type: { schema:z.object({sessionId,selector,text:z.string().max(4000),clear:z.boolean().default(false)}).strict().refine(value=>!/[\r\n\0]/.test(value.text)&&!containsBrowserCredentialText(value.text),{message:"Use one-line non-credential text; owner enters credentials directly in the visible browser."}),description:"Type bounded single-line non-credential text into an editable field. No password/token fields or recognizable credential syntax; owner must enter credentials and MFA directly in the visible browser.",execute:async(input,c)=>runtime.type(c,input.sessionId,input.selector,input.text,input.clear),timeoutMs:10000 },
    ryze_browser_press_key: { schema:z.object({sessionId,key:z.enum(["Enter","Tab","Escape","Backspace","ArrowDown","ArrowUp","PageDown","PageUp","Space"]),approvalDigest:digest}).strict(),description:"L2 approval-gated allowlisted key, including Enter that could submit a form. Prepare exact current page/target/key before execution.",execute:async(input,c)=>runtime.pressKey(c,input.sessionId,input.key,input.approvalDigest),timeoutMs:25000 },
    ryze_browser_scroll: { schema:z.object({sessionId,dx:z.number().int().min(-5000).max(5000).default(0),dy:z.number().int().min(-5000).max(5000).default(500)}).strict(),description:"Scroll the selected DOM viewport by bounded CSS-pixel deltas.",execute:async(input,c)=>runtime.scroll(c,input.sessionId,input.dx,input.dy),timeoutMs:10000 },
    ryze_browser_read_page: { schema:z.object({sessionId,maxChars:z.number().int().min(100).max(12000).default(8000)}).strict(),description:"Read bounded visible page text, title and URL; secret-like strings are redacted. No raw HTML, scripts, cookies, storage or credentials are returned.",execute:async(input,c)=>runtime.readPage(c,input.sessionId,input.maxChars),timeoutMs:15000 },
    ryze_browser_screenshot: { schema:z.object({sessionId}).strict(),description:"Save one bounded PNG viewport screenshot as an owner-scoped Ryze file record and return its fileId; reuse the existing screenshot for this session.",execute:async(input,c)=>runtime.screenshot(c,input.sessionId),timeoutMs:15000 },
    ryze_browser_download_status: { schema:z.object({sessionId}).strict(),description:"Read bounded current-session download status/path/size/SHA-256 and saved fileId; no unsupported, oversized, unapproved, executable or binary downloads are retained.",execute:async(input,c)=>runtime.downloadStatus(c,input.sessionId),timeoutMs:10000 },
    ryze_browser_upload_file: { schema:z.object({sessionId,selector,fileId:z.string().regex(/^file_[A-Za-z0-9_-]{14}$/),approvalDigest:digest}).strict(),description:"L2 approval-gated upload from an existing owner Ryze file ID only, using DOM.setFileInputFiles; prepare exact selector/file/current page/target first.",execute:async(input,c)=>runtime.uploadFile(c,input.sessionId,input.selector,input.fileId,input.approvalDigest),timeoutMs:25000 },
    ryze_browser_close_session: { schema:z.object({sessionId}).strict(),description:"Cancel queued browser work and close the owned browser process and all pages; verified PID/profile identity prevents killing unrelated processes.",execute:async(input,c)=>runtime.closeSession(c.ownerId,input.sessionId),timeoutMs:30000 },
    ryze_browser_prepare_action: { schema:actionInput,description:"Prepare a deterministic L0 audit digest only; no click/key/upload/download/network side effect. Call the exact L2 execution tool again with approvalDigest and its existing owner-dashboard bridge approval. Telegram cannot approve browser actions. Reuse of the same digest never repeats a completed action.",execute:async(input,c)=>{actionFields[input.kind as BrowserActionKind].parse(input.payload);return runtime.prepareAction(c,input.sessionId,input.kind,{...input.payload},{kind:input.kind,payload:{...input.payload}});},timeoutMs:15000 },
    ryze_browser_submit_form: { schema:z.object({sessionId,selector,approvalDigest:digest}).strict(),description:"L2 explicit POST-form submission by form selector after exact owner-approved prepared action digest. No CAPTCHA/MFA/anti-bot bypass.",execute:async(input,c)=>runtime.submitForm(c,input.sessionId,input.selector,input.approvalDigest),timeoutMs:25000 },
    ryze_browser_download_url: { schema:z.object({sessionId,url:z.string().max(2048),approvalDigest:digest}).strict(),description:"L2 explicitly approved public HTTPS safe-file download navigation. Prepare the exact URL first; only allowAndName downloads into the dedicated Ryze directory and only supported bounded file types are retained.",execute:async(input,c)=>runtime.downloadUrl(c,input.sessionId,input.url,input.approvalDigest),timeoutMs:25000 },
  };
  for(const name of BROWSER_TOOL_NAMES) {
    const definition=definitions[name];
    registry.register({name,description:definition.description,risk:browserToolRisk[name],inputSchema:z.toJSONSchema(definition.schema,{io:"input"}) as Record<string,unknown>,validateInput:value=>definition.schema.parse(value),execute:async(input,context)=>definition.execute(input,ctx(context)),validateResult:value=>toolResult.parse(value),timeoutMs:definition.timeoutMs,maxResultBytes:60000});
  }
  browserEvidence.toolsRegistered=BROWSER_TOOL_NAMES.length;
}
export async function describeGovernedBrowserCapabilities(): Promise<CapabilityEntry[]> {
  const runtime=getGovernedBrowserRuntime();let sessions: ReturnType<SQLiteBrowserSessionStore["list"]>=[];try{sessions=runtime.store?.list ? runtime.store.list(1).filter(row=>true):[];}catch{/* no owner-independent DB access; status tool refreshes actual owner evidence */} // Do not infer DB availability from a probe failure.
  const states:CapabilityState[]=["present_in_source","installed","registered"];
  if(browserEvidence.executableFound)states.push("configured");
  if(browserEvidence.initialized)states.push("loaded");
  if(browserEvidence.realSessionTested)states.push("tested");
  if(browserEvidence.executableFound===false)states.push("needs_setup");
  else if(browserEvidence.executableFound===null)states.push("unknown");
  const count=browserEvidence.toolsRegistered;
  return [
    {id:"browser.interactive_cdp_control",label:"Governed interactive Chromium-family browser",category:"browser_desktop",description:"Real Edge/Chrome CDP navigation, tabs, typing, DOM clicks, reads, screenshots, approved forms, uploads and downloads; separate from public-page retrieval.",states,disposition:browserEvidence.executableFound===false?"available_after_setup":browserEvidence.executableFound&&browserEvidence.realSessionTested?"available_now":"unknown",requiresOwnerAction:browserEvidence.executableFound===false,detail:`${count} tools registered; executable=${browserEvidence.executableFound===null?"not yet probed":browserEvidence.executableFound?"found":"missing"}; actual CDP session tested=${browserEvidence.realSessionTested}; active sessions are reported per owner by the status tool.`},
    {id:"browser.interactive_approval_gating",label:"Exact browser action approval and durable audit",category:"governed_execution",description:"L2 OpenCode approval plus prepared deterministic browser digest; no replay, expiry, owner/session/page/target binding, and cancellation.",states:["present_in_source","installed","registered",...(browserEvidence.realSessionTested?["tested" as const]:[])],disposition:browserEvidence.realSessionTested?"available_now":"unknown",requiresOwnerAction:false,detail:"Browser actions use the existing owner-dashboard approval bridge; private Telegram has status/sessions/close only and cannot approve sensitive actions."},
    {id:"browser.desktop_os_automation",label:"Arbitrary Windows desktop mouse, keyboard and window capture",category:"browser_desktop",description:"Operating-system-level interaction with arbitrary applications is not provided by the browser-level CDP implementation.",states:["present_in_source","unavailable"],disposition:"unavailable",requiresOwnerAction:true,detail:"Unavailable: no native trusted UIAccess/UIA broker or safe per-user/no-admin desktop boundary. Chromium sandboxing does not grant desktop control or isolate hostile sites; browser UI approval does not authorize other windows."},
  ];
}
export type GovernedBrowserTelegramCommand = { action:"status" } | { action:"sessions" } | { action:"close"; sessionId:string };
export function isGovernedBrowserTelegramCommand(text: string): boolean { return /^\/browser(?:@\w+)?(?:\s|$)/i.test(text.trim()); }
export function parseGovernedBrowserTelegramCommand(text: string): GovernedBrowserTelegramCommand | null {
  const normalized=text.trim();if(/^\/browser(?:@\w+)?\s+status$/i.test(normalized))return {action:"status"};if(/^\/browser(?:@\w+)?\s+sessions$/i.test(normalized))return {action:"sessions"};
  const close=/^\/browser(?:@\w+)?\s+close\s+([A-Za-z0-9_-]{8,100})$/i.exec(normalized);if(close)return {action:"close",sessionId:close[1]};return null;
}
export type BrowserTelegramReply = { reply:string; status:"handled" | "rejected"; command?:GovernedBrowserTelegramCommand };
export async function handleGovernedBrowserTelegramCommand(input: {userId:number;ownerScope:string;text:string;isPrivate?:boolean;chatId?:string;senderId?:string;store?:SQLiteBrowserSessionStore;onCancel?:(sessionId:string)=>Promise<unknown>|unknown}): Promise<BrowserTelegramReply> {
  if(!Number.isSafeInteger(input.userId)||input.userId<1||input.ownerScope!==`owner:${input.userId}`)throw new Error("Browser Telegram commands require the authenticated owner scope.");
  const reject=(message:string):BrowserTelegramReply=>({reply:`Browser command rejected: ${message}`.slice(0,3500),status:"rejected"});
  if(input.isPrivate===false||input.chatId&&input.chatId!==String(input.userId)||input.senderId&&input.senderId!==String(input.userId))return reject("owner-private Telegram chat only.");
  const command=parseGovernedBrowserTelegramCommand(input.text);if(!command)return reject("Use /browser status, /browser sessions, or /browser close <sessionId>.");
  if(command.action!=="close"&&!input.store)throw new Error("Browser store dependency is required.");
  const store=input.store;const rows=store?.list(input.userId)??[];
  const format=(rows: ReturnType<SQLiteBrowserSessionStore["list"]>)=>rows.slice(0,8).map(row=>`${row.sessionId}: ${row.state}; task=${row.taskId}; updated=${new Date(row.lastActivityAt).toISOString()}`).join("\n");
  const footer="Telegram browser controls are read/control only. Sensitive browser actions require the existing owner-dashboard approval bridge and exact prepared action digest; they cannot be approved through Telegram.";
  if(command.action==="status")return {status:"handled",command,reply:`Browser sessions for this owner: ${rows.length}; active=${rows.filter(row=>row.state==="RUNNING"||row.state==="CREATED").length}. Executable readiness is checked with ryze_browser_status.\n${footer}`.slice(0,3500)};
  if(command.action==="sessions")return {status:"handled",command,reply:`Owner browser sessions (latest 8):\n${format(rows)||"none"}\n${footer}`.slice(0,3500)};
  const row=store!.get(input.userId,command.sessionId);if(["CLOSED","INTERRUPTED","FAILED"].includes(row.state))return {status:"handled",command,reply:`Browser ${row.sessionId} is already terminal (${row.state}); no duplicate cancellation was performed.\n${footer}`};
  if(!input.onCancel)throw new Error("Browser cancellation dependency is required.");
  await input.onCancel(command.sessionId);return {status:"handled",command,reply:`Browser ${row.sessionId} cancellation requested. The owned process and all its pages will be closed; no uncertain action is replayed.\n${footer}`.slice(0,3500)};
}
export const isBrowserTelegramCommand=isGovernedBrowserTelegramCommand;
export const parseBrowserTelegramCommand=parseGovernedBrowserTelegramCommand;
export const handleBrowserTelegramCommand=handleGovernedBrowserTelegramCommand;
export const describeBrowserCapabilities=describeGovernedBrowserCapabilities;
export const registerBrowserTools=registerGovernedBrowserTools;
