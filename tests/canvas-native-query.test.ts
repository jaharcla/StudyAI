import Database from "better-sqlite3";
import { describe,it,expect } from "vitest";
import { CanvasSceneGraphSchema, type CanvasSceneNode, type CanvasSceneEdge, type CanvasSceneGraph } from "../src/canvas/spatial/types.js";
import { queryNativeScene } from "../server/canvas-intelligence/scene/native-query.js";
import { collectNativeQueryRefs,createNativeCanvasQueryTool,readNativeCanvasQuery } from "../server/canvas-intelligence/scene/native-query-tool.js";
import { initializeCanvasSceneSchema,saveCanvasSceneGraph } from "../server/canvas-intelligence/scene/store.js";
import { currentCanvasRevision } from "../server/canvas-analysis/contract.js";
import { presentTutorResponse } from "../server/tutor-presentation.js";
import { recommendedToolsForQuery } from "../server/tutor-retrieval-policy.js";

const scope={boardId:"board",courseId:"course",lessonId:"lesson"};
function node(i:number,x=i*100):CanvasSceneNode{return {id:"q:n"+i,kind:"native-object",ref:{scope:"quickdraw",id:"n"+i},bounds:{x,y:0,width:40,height:40},boundsBasis:"source",text:"Node "+i,recordType:"geo",origin:"quickdraw",verificationStatus:"source",confidence:1,sourceRefs:[],geometry:null,uncertaintyReasons:[]};}
function edge(a:number,b:number,extra:Partial<CanvasSceneEdge>={}):CanvasSceneEdge{return {id:"e:"+a+":"+b,kind:"relation",from:"q:n"+a,to:"q:n"+b,origin:"native",verificationStatus:"source",basis:"explicit",distance:null,confidence:1,sourceRefs:[{scope:"quickdraw",id:"arrow-"+a+"-"+b}],uncertaintyReasons:[],...extra};}
function graph(n=40):CanvasSceneGraph{return CanvasSceneGraphSchema.parse({schemaVersion:1,scope,revision:1,revisionHash:"r1",snapshotHash:"s1",builderVersion:"test",builtAt:"2026-12-07T00:00:00Z",nodes:Array.from({length:n},(_,i)=>node(i)),edges:[edge(0,25),edge(25,39),edge(39,0),edge(0,38,{origin:"model",basis:"model",verificationStatus:"unconfirmed"}),edge(0,37,{kind:"near",origin:"geometry",basis:"bounds",verificationStatus:"derived"})],warnings:[],truncated:false});}
describe("native canvas query",()=>{
 it("uses the entire scene and returns exact directed path with evidence",()=>{
   const res=queryNativeScene(graph(),{operation:"directed_path",anchorId:"q:n0",targetId:"q:n39"});
   expect(res).toMatchObject({status:"path_found",hopCount:2,mutationAuthority:false});
   expect(res).toHaveProperty("path",[0,25,39].map(i=>({id:"q:n"+i,ref:{scope:"quickdraw",id:"n"+i},recordType:"geo",text:"Node "+i})));
   expect(res).toHaveProperty("edges.1.sourceRefs",[{scope:"quickdraw",id:"arrow-25-39"}]);
 });
 it("does not turn proximity or guessed relationships into arrows",()=>{
   expect(queryNativeScene(graph(),{operation:"outgoing",anchorId:"q:n0"})).toMatchObject({status:"matches",matchCount:1,candidates:[{id:"q:n25"}]});
   expect(queryNativeScene(graph(),{operation:"directed_path",anchorId:"q:n0",targetId:"q:n38"})).toMatchObject({status:"not_found_in_recorded_graph"});
 });
 it("handles direction and cycles",()=>{
   expect(queryNativeScene(graph(),{operation:"incoming",anchorId:"q:n0"})).toMatchObject({status:"matches",matchCount:1,candidates:[{id:"q:n39"}]});
   expect(queryNativeScene(graph(),{operation:"directed_path",anchorId:"q:n25",targetId:"q:n0"})).toMatchObject({status:"path_found",hopCount:2});
 });
 it("distinguishes unknown from absent in a truncated scene",()=>{
   expect(queryNativeScene({...graph(),truncated:true},{operation:"directed_path",anchorId:"q:n0",targetId:"q:n1"})).toMatchObject({status:"unknown"});
   expect(queryNativeScene(graph(),{operation:"outgoing",anchorId:"q:missing"})).toMatchObject({status:"unknown_anchor"});
   expect(queryNativeScene(graph(),{operation:"directed_path",anchorId:"q:n0",targetId:"q:missing"})).toMatchObject({status:"unknown_target"});
 });
 it("computes left/right relations directly from source bounds and limits output",()=>{
   expect(queryNativeScene(graph(),{operation:"right_of",anchorId:"q:n0",limit:2})).toMatchObject({status:"matches",matchCount:39,outputTruncated:true,candidates:[{id:"q:n1"},{id:"q:n2"}]});
   expect(queryNativeScene(graph(),{operation:"left_of",anchorId:"q:n39",limit:1})).toMatchObject({matchCount:39,candidates:[{id:"q:n38"}]});
 });
 it("does not include uncertain nodes in exact matches",()=>{
   const g=graph();g.nodes.push({...node(40,10),verificationStatus:"unconfirmed"});
   expect(queryNativeScene(g,{operation:"overlaps",anchorId:"q:n0"})).toMatchObject({matchCount:0});
   expect(queryNativeScene(g,{operation:"outgoing",anchorId:"q:n40"})).toMatchObject({status:"unknown_anchor"});
 });
 it("handles long paths without returning excessive output",()=>{
   const g=graph();g.edges=Array.from({length:39},(_,i)=>edge(i,i+1));
   expect(queryNativeScene(g,{operation:"directed_path",anchorId:"q:n0",targetId:"q:n39"})).toMatchObject({status:"path_found_output_limited",hopCount:39});
 });
 it("uses active saved scope and revision, and runs as an actual LangChain tool",async()=>{
   const db=new Database(":memory:");
   try{
     db.exec("CREATE TABLE canvases(id TEXT PRIMARY KEY,course_id TEXT,lesson_id TEXT,revision INTEGER,document TEXT)");
     initializeCanvasSceneSchema(db);
     const document=JSON.stringify({version:1,snapshot:{document:{store:{}}},objects:[]});
     db.prepare("INSERT INTO canvases VALUES(?,?,?,?,?)").run(scope.boardId,scope.courseId,scope.lessonId,1,document);
     const current=currentCanvasRevision({...scope,revision:1,document});
     const bound={...scope,expectedRevision:1};
     const input={operation:"directed_path" as const,anchorId:"q:n0",targetId:"q:n39"};
     expect(readNativeCanvasQuery(db,bound,input)).toMatchObject({status:"index_unavailable"});
     saveCanvasSceneGraph(db,{...graph(),revisionHash:current.revisionHash,snapshotHash:current.snapshotHash});
     const result=await createNativeCanvasQueryTool(db,bound).invoke(input);
     expect(JSON.parse(result as string)).toMatchObject({status:"path_found",hopCount:2});
     expect(readNativeCanvasQuery(db,{...bound,courseId:"other"},input)).toMatchObject({status:"scope_mismatch"});
     db.prepare("UPDATE canvases SET revision=2").run();
     expect(readNativeCanvasQuery(db,bound,input)).toMatchObject({status:"stale_revision"});
   }finally{db.close();}
 });
 it("resolves exact labels, preserves scientific case and declines duplicate names",()=>{
   const g=graph();
   g.nodes[0]={...g.nodes[0],text:"CO"};
   g.nodes[25]={...g.nodes[25],text:"Co"};
   g.nodes[39]={...g.nodes[39],text:"CO2"};
   expect(queryNativeScene(g,{operation:"directed_path",anchorLabel:"CO",targetLabel:"Co"})).toMatchObject({status:"path_found",hopCount:1});
   expect(queryNativeScene(g,{operation:"outgoing",anchorLabel:"co"})).toMatchObject({status:"unknown_anchor"});
   g.nodes[1]={...g.nodes[1],text:"CO"};
   expect(queryNativeScene(g,{operation:"outgoing",anchorLabel:"CO"})).toMatchObject({status:"ambiguous_anchor",candidateCount:2});
   expect(queryNativeScene({...g,truncated:true},{operation:"outgoing",anchorLabel:"Co"})).toMatchObject({status:"unknown_anchor"});
 });
 it("keeps connection provenance and permits citations only from actual query results",()=>{
   const g=graph();
   g.edges=[edge(0,25,{origin:"science",verificationStatus:"derived",sourceRefs:[{scope:"science",id:"relationship25"}]})];
   const out=queryNativeScene(g,{operation:"directed_path",anchorId:"q:n0",targetId:"q:n25"});
   expect(out).toHaveProperty("edges.0.verificationStatus","derived");
   const refs=collectNativeQueryRefs(out);
   expect(refs.get("science:relationship25")).toBe("Recorded connection");
   expect(refs.get("quickdraw:n25")).toBe("Node 25");
   const response=presentTutorResponse("There is a recorded connection. (canvas: science:relationship25) (canvas: quickdraw:invented)",[],{canvasRefs:refs});
   expect(response.citations.map(c=>c.sourceRef)).toEqual(["science:relationship25"]);
   expect(response.answer).not.toContain("invented");
   expect(collectNativeQueryRefs({status:"unknown",path:[{ref:{scope:"science",id:"invented"}}]}).size).toBe(0);
 });
 it("does not count zero-area bounds as overlapping",()=>{
   const g=graph();g.nodes.push({...node(40,10),bounds:{x:10,y:10,width:0,height:0}});
   expect(queryNativeScene(g,{operation:"overlaps",anchorId:"q:n0"})).toMatchObject({matchCount:0});
 });
 it("routes topology questions to the native tool, with discovery tools available",()=>{
   const available=["query_canvas_native","get_canvas_scene","search_canvas_evidence"];
   expect(recommendedToolsForQuery("Is there a directed path from A to B?",available)).toEqual(available);
 });
});
