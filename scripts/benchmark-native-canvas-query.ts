import Database from "better-sqlite3";
import { performance } from "node:perf_hooks";
import fs from "node:fs";
import { CanvasSceneGraphSchema, type CanvasSceneGraph, type CanvasSceneEdge } from "../src/canvas/spatial/types.js";
import { boundedSceneSlice } from "../src/canvas/ai/scene-tools.js";
import { initializeCanvasSceneSchema,saveCanvasSceneGraph,searchCanvasScene } from "../server/canvas-intelligence/scene/store.js";
import { queryNativeScene } from "../server/canvas-intelligence/scene/native-query.js";
import { currentCanvasRevision } from "../server/canvas-analysis/contract.js";
import { readNativeCanvasQuery } from "../server/canvas-intelligence/scene/native-query-tool.js";
const db=new Database(":memory:");
db.exec("CREATE TABLE canvases(id TEXT PRIMARY KEY,course_id TEXT,lesson_id TEXT,revision INTEGER,document TEXT)");
initializeCanvasSceneSchema(db);
const rows:any[]=[];
for(const size of [16,40,100,500]){
 const scope={boardId:"board-"+size,courseId:"lab",lessonId:"lesson"};
 const document=JSON.stringify({version:1,snapshot:{document:{store:{}}},objects:[]});
 db.prepare("INSERT INTO canvases VALUES(?,?,?,?,?)").run(scope.boardId,scope.courseId,scope.lessonId,1,document);
 const current=currentCanvasRevision({...scope,revision:1,document});
 const ids=Array.from({length:size},(_,i)=>"s:n"+i);
 const labels=ids.map((_,i)=>"term"+i.toString().padStart(4,"0"));
 // Two disjoint chains, each with deterministic skip edges. Label and endpoint IDs supplied equally.
 const pairs:Array<[number,number]>=[];
 for(let i=0;i<size-1;i++)if(i!==Math.floor(size/2)-1)pairs.push([i,i+1]);
 for(let i=0;i<size-3;i+=5)if(Math.floor(i/(size/2))===Math.floor((i+3)/(size/2)))pairs.push([i,i+3]);
 const edges=pairs.map(([a,b],i):CanvasSceneEdge=>({id:"e"+i,kind:"relation",from:ids[a],to:ids[b],origin:"science",verificationStatus:"derived",basis:"explicit",distance:null,confidence:1,sourceRefs:[{scope:"science",id:"relationship"+i}],uncertaintyReasons:[]}));
 const g:CanvasSceneGraph=CanvasSceneGraphSchema.parse({schemaVersion:1,scope,revision:1,revisionHash:current.revisionHash,snapshotHash:current.snapshotHash,builderVersion:"benchmark",builtAt:"2026-12-07T00:00:00Z",nodes:ids.map((id,i)=>({id,kind:"scientific-object",ref:{scope:"science",id:"n"+i},bounds:{x:(i%20)*100,y:Math.floor(i/20)*100,width:40,height:40},boundsBasis:"source",text:labels[i],recordType:"concept",origin:"science",verificationStatus:"source",confidence:1,sourceRefs:[],geometry:null,uncertaintyReasons:[]})),edges,warnings:[],truncated:false});
 saveCanvasSceneGraph(db,g);
 const preview=boundedSceneSlice(g);
 for(let i=0;i<20;i++){
  const half=size/2;
  const a=Math.floor(i%10* (half-2)/9);
  const b=i<10?half-1:half+(i%Math.min(10,half));
  const expected=i<10; // same chain forward, or disconnected
  const anchorId=ids[a],targetId=ids[b];
  // Existing read surfaces: bounded preview and one FTS search for each named endpoint.
  // This is an evidence-coverage comparison, not a live LLM benchmark.
  let t=performance.now();
  const f1=searchCanvasScene(db,{...scope,revisionHash:g.revisionHash},labels[a],8);
  const f2=searchCanvasScene(db,{...scope,revisionHash:g.revisionHash},labels[b],8);
  const visible=new Map([...preview.edges,...f1.edges,...f2.edges].map(e=>[e.id,e]));
  const reached=new Set([anchorId]);let changed=true;while(changed){changed=false;for(const e of visible.values()){if(e.kind==="relation"&&e.basis==="explicit"&&reached.has(e.from)&&!reached.has(e.to)){reached.add(e.to);changed=true;}}}
  const baselineMs=performance.now()-t;
  // When the graph is not entirely visible, a missing path is unknown, not false.
  const baseline=reached.has(targetId)?true:visible.size===edges.length?false:null;
  t=performance.now();const out=queryNativeScene(g,{operation:"directed_path",anchorId,targetId});const nativeMs=performance.now()-t;
  t=performance.now();const persisted=readNativeCanvasQuery(db,{...scope,expectedRevision:1},{operation:"directed_path",anchorLabel:labels[a],targetLabel:labels[b]});const persistedMs=performance.now()-t;
  const native=out.status==="path_found"||out.status==="path_found_output_limited"?true:out.status==="not_found_in_recorded_graph"?false:null;
  const stored=persisted.status==="path_found"||persisted.status==="path_found_output_limited"?true:persisted.status==="not_found_in_recorded_graph"?false:null;
  rows.push({size,a,b,expected,baseline,native,stored,baselineMs,nativeMs,persistedMs,previewNodes:preview.nodes.length,visibleEdges:visible.size,totalEdges:edges.length});
 }
}
const median=(a:number[])=>a.sort((a,b)=>a-b)[Math.floor(a.length/2)];
for(const size of [16,40,100,500]){const a=rows.filter(r=>r.size===size);console.log(JSON.stringify({size,n:a.length,baselineCorrect:a.filter(r=>r.baseline===r.expected).length,baselineUnknown:a.filter(r=>r.baseline===null).length,nativeCorrect:a.filter(r=>r.native===r.expected).length,persistedCorrect:a.filter(r=>r.stored===r.expected).length,baselineMedianMs:median(a.map(r=>r.baselineMs)),nativeMedianMs:median(a.map(r=>r.nativeMs)),persistedMedianMs:median(a.map(r=>r.persistedMs))}));}
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(rows,null,2));
db.close();
