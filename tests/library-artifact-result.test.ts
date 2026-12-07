import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@copilotkit/react-core/v2", () => ({useFrontendTool:vi.fn()}));
vi.mock("../src/learning/make-practice", () => ({makePractice:vi.fn()}));
vi.mock("../src/artifacts/api", () => ({generateSlideDeck:vi.fn()}));
import {makeLibraryArtifact} from "../src/tutor/LibraryArtifactTool";
const request={kind:"study-guide" as const,focus:"equilibrium"};
afterEach(()=>vi.unstubAllGlobals());
describe("Tutor study guide result",()=>{
  it("preserves the saved fallback and review notice instead of claiming a structured guide",async()=>{
    vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({id:"guide",title:"Forces",acceptance:"pending",notice:"Saved cited excerpts because formatting failed."}),{status:201})));
    const result=await makeLibraryArtifact("course","lesson",request);
    expect(result).toEqual({status:"ok",message:"Study guide “Forces” is saved in your Studio Library for review. Saved cited excerpts because formatting failed."});
  });
  it("reports normal saved output and failure distinctly",async()=>{
    vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({id:"guide",title:"Forces",acceptance:"pending"}),{status:201})));
    expect(await makeLibraryArtifact("course","lesson",request)).toMatchObject({status:"ok",message:expect.stringContaining("saved in your Studio Library for review")});
    vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({error:"503 upstream"}),{status:503})));
    expect(await makeLibraryArtifact("course","lesson",request)).toMatchObject({status:"error",message:expect.stringContaining("isn't responding")});
  });
});
