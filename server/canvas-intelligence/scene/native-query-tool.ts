import { tool } from "@langchain/core/tools";
import type Database from "better-sqlite3";
import { currentCanvasRevision, type AuthoritativeCanvasRevision } from "../../canvas-analysis/contract.js";
import { loadCanvasSceneGraph } from "./store.js";
import { nativeCanvasQuerySchema, queryNativeScene } from "./native-query.js";
type Scope={boardId:string;courseId:string;lessonId:string;expectedRevision:number};
export function readNativeCanvasQuery(db:Database.Database,scope:Scope,input:unknown){
 const row=db.prepare("SELECT id AS boardId,course_id AS courseId,lesson_id AS lessonId,revision,document FROM canvases WHERE id=? AND course_id=? AND lesson_id=?")
  .get(scope.boardId,scope.courseId,scope.lessonId) as AuthoritativeCanvasRevision|undefined;
 if(!row)return {status:"scope_mismatch",mutationAuthority:false};
 if(row.revision!==scope.expectedRevision)return {status:"stale_revision",mutationAuthority:false};
 try{
   const current=currentCanvasRevision(row);
   const graph=loadCanvasSceneGraph(db,scope.boardId,current.revisionHash);
   if(!graph)return {status:"index_unavailable",reason:"Read/build the active canvas scene before querying recorded relations.",mutationAuthority:false};
   if(graph.scope.boardId!==scope.boardId||graph.scope.courseId!==scope.courseId||graph.scope.lessonId!==scope.lessonId||graph.revision!==row.revision||graph.snapshotHash!==current.snapshotHash)
      return {status:"scope_or_revision_mismatch",mutationAuthority:false};
   return queryNativeScene(graph,input);
 }catch{return {status:"query_unavailable",reason:"Current scene could not be queried safely.",mutationAuthority:false};}
}
export function createNativeCanvasQueryTool(db:Database.Database,scope:Scope){
 return tool(async input=>JSON.stringify(readNativeCanvasQuery(db,scope,input)),{
   name:"query_canvas_native",
   description:"Read-only exact query over the active saved scene, including objects beyond the short scene preview. Use real scene node IDs (q: or s:). Find left/right/above/below/overlapping source bounds, explicit incoming/outgoing connections, or a directed path. Returns recorded topology, not causal truth. Unknown/stale/partial results must not be treated as absence. No editing permission.",
   schema:nativeCanvasQuerySchema,
 });
}
