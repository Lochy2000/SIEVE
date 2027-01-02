import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it, expect } from "vitest";
const exec = promisify(execFile);

// Exercise the actual bundled GitHub Action, with a loopback-only fake GitHub API.
// There are no provider credentials or real network destinations in this test.
async function runBundledReport(forged: boolean) {
  const dir = await mkdtemp(join(tmpdir(), "sieve-entry-"));
  const calls: string[] = [];
  const headSha = "b".repeat(40), baseSha = "a".repeat(40);
  const pr = { number: 7, state: "open", draft: false, head: { sha:headSha,repo:{id:42} },base:{sha:baseSha,repo:{id:42}} };
  const server = createServer((req,res) => {
    calls.push(`${req.method} ${req.url}`);
    res.setHeader("content-type", "application/json");
    if (req.url?.startsWith("/repos/acme/widgets/contents/")) { res.statusCode=404; res.end(JSON.stringify({message:"Not Found"})); }
    else if (req.url?.startsWith("/repos/acme/widgets/pulls/7")) res.end(JSON.stringify(pr));
    else { res.statusCode=400; res.end(JSON.stringify({message:"Unexpected operation"})); }
  });
  try {
    await new Promise<void>((ok,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",ok);});
    const addr = server.address(); if (!addr || typeof addr === "string") throw new Error("No test server address");
    const event=join(dir,"event.json"), artifact=join(dir,"decision.json"), summary=join(dir,"summary.md"), output=join(dir,"output.txt");
    await Promise.all([
      writeFile(event,JSON.stringify({repository:{id:42,full_name:"acme/widgets",default_branch:"main"},pull_request:pr})),
      writeFile(artifact,JSON.stringify({schemaVersion:1,target:{repository:"acme/widgets",repositoryId:42,number:forged?8:7,runId:80,runAttempt:1,targetType:"pull_request",headSha,baseSha},decision:{targetType:"pull_request",number:forged?8:7,labels:[],classification:"localized",escalated:false,reviewStatus:"triage_only",reviewReason:"not_configured",confidence:{risk_level:.46,missing_tests:.05},telemetry:{provider:"fake",model:"fake",latencyMs:1}}})),
      writeFile(summary,""),writeFile(output,""),
    ]);
    const env = { PATH: process.env.PATH, GITHUB_API_URL:`http://127.0.0.1:${addr.port}`,GITHUB_REPOSITORY:"acme/widgets",GITHUB_EVENT_NAME:"pull_request",GITHUB_EVENT_PATH:event,GITHUB_RUN_ID:"80",GITHUB_RUN_ATTEMPT:"1",GITHUB_STEP_SUMMARY:summary,GITHUB_OUTPUT:output,"INPUT_MODE":"report","INPUT_GITHUB-TOKEN":"fake-token","INPUT_DRY-RUN":"true","INPUT_DECISION-FILE":artifact };
    let error = "";
    try { await exec(process.execPath,[resolve("dist/index.js")],{env,timeout:10000}); }
    catch(e) { const result = e as { stdout?: string; stderr?: string }; error = `${String(e)}\n${result.stdout ?? ""}\n${result.stderr ?? ""}`; }
    return { error,summary:await readFile(summary,"utf8"),calls };
  } finally { await new Promise<void>(ok=>server.close(()=>ok())); await rm(dir,{recursive:true,force:true}); }
}

describe("bundled action entry point",()=>{
  it("uses trusted same-event snapshot and dry-run summary without mutations",async()=>{
    const result=await runBundledReport(false);
    expect(result.error).toBe("");
    expect(result.summary).toContain("code review was not run");
    expect(result.summary).toContain("5.0%");
    expect(result.calls.some(c=>c.includes("/pulls/7"))).toBe(true);
    expect(result.calls.every(c=>c.startsWith("GET "))).toBe(true);
  },15000);
  it("rejects an artifact targeting another PR without reporting",async()=>{
    const result=await runBundledReport(true);
    expect(result.error).toContain("trusted workflow event");
    expect(result.calls.every(c=>c.startsWith("GET "))).toBe(true);
    expect(result.calls.some(c=>c.includes("/pulls/8"))).toBe(false);
    expect(result.summary).toBe("");
  },15000);
});
