import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { assertPublicBrowserDestination, containsBrowserCredentialText, sanitizeBrowserUrlForDisplay, browserActionDigest, classifyBrowserAction, isPublicBrowserAddress, parseBrowserAllowedOrigins, validateBrowserUrl, assertBrowserSafePath } from "./governedBrowserPolicy";
import { ensureBrowserSchema, SQLiteBrowserSessionStore } from "./governedBrowserStore";
import { browserExecutableCandidates, browserLaunchArguments, createBrowserProfileLayout, reconcileBrowserOrphans } from "./governedBrowserLauncher";
import { describeGovernedBrowserCapabilities } from "./governedBrowserTools";
const guard = process.env.RYZE_ALLOW_LOOPBACK_BROWSER_FOR_TESTS;
afterEach(() => { if(guard===undefined)delete process.env.RYZE_ALLOW_LOOPBACK_BROWSER_FOR_TESTS;else process.env.RYZE_ALLOW_LOOPBACK_BROWSER_FOR_TESTS=guard;delete process.env.RYZE_BROWSER_ALLOWED_ORIGINS; });
describe("governed browser URL policy", () => {
  it("accepts public HTTPS and rejects non-HTTPS external URLs, credentials and custom external ports", () => {
    expect(validateBrowserUrl("https://example.com/path",{allowedOrigins:["https://example.com"]}).origin).toBe("https://example.com");
    for(const url of ["http://example.com","ftp://example.com","https://user:secret@example.com","https://example.com:8443","https://example.com\n"]) expect(()=>validateBrowserUrl(url,{allowedOrigins:["https://example.com"]})).toThrow();
  });
  it("denies private/loopback/link-local/metadata, mapped and IPv6 reserved destinations", () => {
    for(const address of ["127.0.0.1","10.1.2.3","172.20.1.2","192.168.1.1","169.254.169.254","100.64.0.1","198.18.0.1","203.0.113.5","224.0.0.1","0.0.0.0","::1","fc00::1","fe80::1","2001:db8::1","2002:c000:0201::1","::ffff:127.0.0.1"]) {
      expect(isPublicBrowserAddress(address),address).toBe(false);
      expect(()=>validateBrowserUrl(`https://[${address}]/`)).toThrow();
    }
    expect(isPublicBrowserAddress("8.8.8.8")).toBe(true);
    expect(isPublicBrowserAddress("2606:4700:4700::1111")).toBe(true);
  });
  it("requires an actual guarded test seam for HTTP loopback", () => {
    const policy={allowedOrigins:["https://localhost","http://127.0.0.1:34567"]};
    delete process.env.RYZE_ALLOW_LOOPBACK_BROWSER_FOR_TESTS;
    expect(()=>validateBrowserUrl("http://127.0.0.1:34567/",policy)).toThrow();
    expect(()=>validateBrowserUrl("https://localhost/",policy)).toThrow();
    process.env.RYZE_ALLOW_LOOPBACK_BROWSER_FOR_TESTS="true";
    expect(validateBrowserUrl("http://127.0.0.1:34567/",policy).port).toBe("34567");
    expect(()=>validateBrowserUrl("http://[::ffff:127.0.0.1]/",policy)).toThrow();
    expect(()=>validateBrowserUrl("http://localhost.example.com/",policy)).toThrow();
  });
  it("rejects DNS rebinding/private answers and mixed public/private answers", async () => {
    const policy = {allowLoopbackForTests:false,allowedOrigins:["https://example.com"]};
    await expect(assertPublicBrowserDestination("https://example.com",policy,async()=>[{address:"8.8.8.8",family:4}])).resolves.toBeInstanceOf(URL);
    await expect(assertPublicBrowserDestination("https://example.com",policy,async()=>[{address:"127.0.0.1",family:4}])).rejects.toThrow(/private/);
    await expect(assertPublicBrowserDestination("https://example.com",policy,async()=>[{address:"8.8.8.8",family:4},{address:"10.0.0.1",family:4}])).rejects.toThrow(/private/);
    await expect(assertPublicBrowserDestination("https://example.com",policy,async()=>{throw new Error("NXDOMAIN");})).rejects.toThrow(/resolution failed/);
  });
  it("enforces session and environment origin allowlists", () => {
    expect(()=>validateBrowserUrl("https://example.com",{allowedOrigins:["https://other.com"]})).toThrow(/allowlist/);
    expect(()=>parseBrowserAllowedOrigins("https://example.com/path")).toThrow();
    process.env.RYZE_BROWSER_ALLOWED_ORIGINS="https://example.com";
    expect(()=>validateBrowserUrl("https://other.com")).toThrow(/allowlist/);
  });
  it("rejects recognizable credentials in free text", () => { for(const text of ["password=owner-secret","api_key: secret-token","Bearer abcdefghijklmnop","sk-12345678901234567890"])expect(containsBrowserCredentialText(text)).toBe(true);expect(containsBrowserCredentialText("Alice")).toBe(false);expect(containsBrowserCredentialText("The password policy is documented")).toBe(false); });
  it("removes userinfo and recognized credential query fields from display records", () => {
    expect(sanitizeBrowserUrlForDisplay("https://owner:secret@example.com/path?token=private&ok=1&api_key=private#view")).toBe("https://example.com/path?ok=1#view");
  });
  it("keeps approved paths inside Ryze roots", () => {
    expect(()=>assertBrowserSafePath("/root/other/file","/root/profile")).toThrow(/escaped/);
    expect(assertBrowserSafePath("/root/profile/downloads/a.txt","/root/profile")).toBe("/root/profile/downloads/a.txt");
  });
});
describe("browser action classification and deterministic digest", () => {
  it("classifies submit controls, Enter, forms, uploads and downloads as sensitive", () => {
    expect(classifyBrowserAction({kind:"click",control:{tag:"button",type:"submit"}}).sensitive).toBe(true);
    expect(classifyBrowserAction({kind:"click",control:{tag:"input",type:"image"}}).sensitive).toBe(true);
    expect(classifyBrowserAction({kind:"click",control:{tag:"div",form:true}}).sensitive).toBe(true);
    expect(classifyBrowserAction({kind:"press_key",key:"Enter"}).sensitive).toBe(true);
    for(const kind of ["submit_form","upload_file","download_url"] as const)expect(classifyBrowserAction({kind}).sensitive).toBe(true);
    expect(classifyBrowserAction({kind:"click",control:{tag:"button",type:"button"}}).sensitive).toBe(false);
  });
  it("canonicalizes key order and binds owner/session/page/target/action", () => {
    const base={ownerId:1,sessionId:"browser_12345",kind:"click" as const,payload:{selector:"#go",a:1},origin:"https://example.com",targetId:"target1"};
    expect(browserActionDigest(base)).toBe(browserActionDigest({...base,payload:{a:1,selector:"#go"}}));
    for(const change of [{ownerId:2},{sessionId:"browser_other"},{origin:"https://other.com"},{targetId:"target2"},{payload:{selector:"#other"}}])expect(browserActionDigest({...base,...change})).not.toBe(browserActionDigest(base));
  });
});
function setup() {
  const sqlite=new Database(":memory:");sqlite.pragma("foreign_keys = ON");sqlite.exec("CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE ryze_tasks(id TEXT PRIMARY KEY,userId INTEGER); INSERT INTO users VALUES(1),(2); INSERT INTO ryze_tasks VALUES('task_1234',1),('task_other',1);");ensureBrowserSchema(sqlite);ensureBrowserSchema(sqlite);
  let now=1_000_000;const store=new SQLiteBrowserSessionStore(sqlite,1,()=>now,60000);
  return {sqlite,store,setNow:(value:number)=>{now=value;},now:()=>now};
}
const binding={ownerId:1,taskId:"task_1234",chatId:"1",senderId:"1",profileDir:"/tmp/browser/profile",downloadDir:"/tmp/browser/profile/downloads"};
describe("durable browser session and exact action approval", () => {
  it("idempotently creates one owner/task session, enforces concurrency and owner/chat binding", () => {
    const {sqlite,store}=setup();const row=store.create(binding);expect(store.create(binding).sessionId).toBe(row.sessionId);expect(()=>store.create({...binding,taskId:"task_other"})).toThrow(/already has an active/);expect(()=>store.get(2,row.sessionId)).toThrow(/owner/);expect(()=>store.assertBinding(1,row.sessionId,{chatId:"2",senderId:"1"})).toThrow(/chat/);store.transition(1,row.sessionId,"RUNNING","ready");expect(store.create(binding).state).toBe("RUNNING");expect(()=>sqlite.prepare("UPDATE ryze_browser_sessions SET ownerId=2").run()).toThrow(/immutable/);sqlite.close();
  });
  it("rejects invalid lifecycle transitions and reconciles uncertain sessions/actions without replay", () => {
    const {sqlite,store}=setup();const row=store.create(binding);store.transition(1,row.sessionId,"RUNNING","ready");const payload={selector:"#button"};const action=store.prepareAction({ownerId:1,sessionId:row.sessionId,kind:"click",actionDigest:"a".repeat(64),payload,summary:{selector:"#button"}});expect(action.state).toBe("PREPARED");expect(()=>store.transition(1,row.sessionId,"CREATED","bad")).toThrow(/Invalid/);expect(store.reconcile(1)).toHaveLength(1);expect(store.get(1,row.sessionId).state).toBe("INTERRUPTED");expect(store.getAction(1,action.actionId).state).toBe("INTERRUPTED");expect(()=>store.claimAction({ownerId:1,sessionId:row.sessionId,kind:"click",payload,actionDigest:action.actionDigest,ownerConfirmed:true})).toThrow(/expired, cancelled, interrupted/);sqlite.close();
  });
  it("requires explicit owner confirmation and rejects missing, mismatched, expired or replayed approvals", () => {
    const {sqlite,store,setNow}=setup();const row=store.create(binding);store.transition(1,row.sessionId,"RUNNING","ready");const payload={selector:"#submit"};const digest="b".repeat(64);const action=store.prepareAction({ownerId:1,sessionId:row.sessionId,kind:"click",actionDigest:digest,payload,summary:{selector:"#submit"}});
    expect(()=>store.claimAction({ownerId:1,sessionId:row.sessionId,kind:"click",payload,actionDigest:"c".repeat(64),ownerConfirmed:true})).toThrow(/Prepare/);expect(()=>store.claimAction({ownerId:1,sessionId:row.sessionId,kind:"click",payload,actionDigest:digest,ownerConfirmed:false})).toThrow(/confirmation/);expect(()=>store.claimAction({ownerId:1,sessionId:row.sessionId,kind:"click",payload:{selector:"#changed"},actionDigest:digest,ownerConfirmed:true})).toThrow(/mismatch/);setNow(1_070_000);expect(()=>store.claimAction({ownerId:1,sessionId:row.sessionId,kind:"click",payload,actionDigest:digest,ownerConfirmed:true})).toThrow(/expired/);sqlite.close();
  });
  it("atomically claims once, retains result, and never repeats a completed external action", () => {
    const {sqlite,store}=setup();const row=store.create(binding);store.transition(1,row.sessionId,"RUNNING","ready");const payload={selector:"#submit"};const action=store.prepareAction({ownerId:1,sessionId:row.sessionId,kind:"click",actionDigest:"d".repeat(64),payload,summary:{selector:"#submit"}});expect(store.claimAction({ownerId:1,sessionId:row.sessionId,kind:"click",payload,actionDigest:action.actionDigest,ownerConfirmed:true}).state).toBe("EXECUTE");expect(()=>store.claimAction({ownerId:1,sessionId:row.sessionId,kind:"click",payload,actionDigest:action.actionDigest,ownerConfirmed:true})).toThrow(/already claimed/);store.finishAction(1,action.actionId,{clicked:"#submit",done:true});expect(store.claimAction({ownerId:1,sessionId:row.sessionId,kind:"click",payload,actionDigest:action.actionDigest,ownerConfirmed:true})).toEqual({state:"ALREADY_SUCCEEDED",result:{clicked:"#submit",done:true}});expect(()=>store.finishAction(1,action.actionId,{done:true})).toThrow(/not executing/);sqlite.close();
  });
  it("refuses duplicate digest rebinding and secret-bearing audit summaries", () => {
    const {sqlite,store}=setup();const row=store.create(binding);store.transition(1,row.sessionId,"RUNNING","ready");const actionDigest="e".repeat(64);store.prepareAction({ownerId:1,sessionId:row.sessionId,kind:"click",actionDigest,payload:{selector:"#a"},summary:{selector:"#a"}});expect(()=>store.prepareAction({ownerId:1,sessionId:row.sessionId,kind:"click",actionDigest,payload:{selector:"#b"},summary:{selector:"#b"}})).toThrow(/different input/);expect(()=>store.prepareAction({ownerId:1,sessionId:row.sessionId,kind:"click",actionDigest:"f".repeat(64),payload:{selector:"#b"},summary:{secret:"api_key=super-secret-1234567890"}})).toThrow(/secret/);sqlite.close();
  });
  it("cancels prepared/executing actions and closes sessions idempotently", () => {
    const {sqlite,store}=setup();const row=store.create(binding);store.transition(1,row.sessionId,"RUNNING","ready");const payload={key:"Enter"};const action=store.prepareAction({ownerId:1,sessionId:row.sessionId,kind:"press_key",actionDigest:"1".repeat(64),payload,summary:{key:"Enter"}});expect(store.cancelPending(1,row.sessionId)).toBe(1);expect(store.getAction(1,action.actionId).state).toBe("CANCELLED");store.transition(1,row.sessionId,"CLOSED","closed");expect(store.transition(1,row.sessionId,"CLOSED","again").state).toBe("CLOSED");sqlite.close();
  });
});
describe("browser launcher fixed profile boundary and evidence", () => {
  it("builds bounded Edge-first Windows candidates and Linux Chrome-family candidates", () => {
    const windows=browserExecutableCandidates({platform:"win32",environment:{ProgramFiles:"C:\\Program Files",LOCALAPPDATA:"C:\\Users\\o\\AppData\\Local",RYZE_BROWSER_BINARY:"C:\\Ryze\\browser.exe"}});expect(windows).toEqual(["C:\\Ryze\\browser.exe"]);
    const defaults=browserExecutableCandidates({platform:"win32",environment:{ProgramFiles:"C:\\Program Files"}});expect(defaults[0]).toMatch(/Microsoft.Edge/);expect(defaults[1]).toMatch(/Google.Chrome/);
    expect(browserExecutableCandidates({platform:"linux",pathValue:"/opt/bin"})).toEqual(["/opt/bin/chromium","/opt/bin/chromium-browser","/opt/bin/google-chrome"]);
  });
  it("dedicated profile and headless arguments bind CDP to loopback and fixed flags only", () => {
    const layout=createBrowserProfileLayout(42,"task_1234",{LOCALAPPDATA:"/approved"},'/tmp');expect(layout.profileDir).toContain("/RyzeFramework/browser/owner-42/task-task_1234");expect(()=>createBrowserProfileLayout(42,"../bad")).toThrow();const args=browserLaunchArguments(layout);expect(args).toContain("--remote-debugging-port=0");expect(args).toContain("--remote-debugging-address=127.0.0.1");expect(args).toContain("--headless=new");expect(args).not.toContain("--no-sandbox");expect(args.join(" ")).toContain(`--user-data-dir=${layout.profileDir}`);expect(browserLaunchArguments(layout,true)).not.toContain("--headless=new");
  });
  it("orphan cleanup refuses missing identity and verifies exact process/profile before stopping", async() => {
    let stopped=0;const adapter={verifyOrphan:async(input:any)=>({pid:input.pid,profileDir:input.profileDir,processIdentity:input.processIdentity,process:{},executable:""}),stop:async()=>{stopped++;return true;},launch:async()=>{throw new Error("unused");}};
    expect(await reconcileBrowserOrphans({records:[{pid:10,profileDir:"/x",processIdentity:null}],adapter})).toEqual({killed:0,skipped:1});expect(await reconcileBrowserOrphans({records:[{pid:10,profileDir:"/x",processIdentity:"verified"}],adapter})).toEqual({killed:1,skipped:0});expect(stopped).toBe(1);
  });
  it("inventory never claims tested CDP or desktop automation without runtime evidence", async () => {const entries=await describeGovernedBrowserCapabilities();const browser=entries.find(entry=>entry.id==="browser.interactive_cdp_control")!;expect(browser.states).not.toContain("tested");expect(browser.disposition).toBe("unknown");expect(entries.find(entry=>entry.id==="browser.desktop_os_automation")!.disposition).toBe("unavailable");});
});
