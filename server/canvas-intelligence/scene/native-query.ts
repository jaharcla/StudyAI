import { z } from "zod";
import type { CanvasSceneGraph, CanvasSceneNode, CanvasSceneEdge } from "../../../src/canvas/spatial/types.js";

const id = z.string().min(1).max(512);
export const nativeCanvasQuerySchema = z.object({
  operation: z.enum(["left_of","right_of","above","below","overlaps","outgoing","incoming","directed_path"]),
  anchorId: id,
  targetId: id.optional(),
  recordType: z.string().min(1).max(64).optional(),
  limit: z.number().int().min(1).max(12).optional(),
}).strict().superRefine((q,ctx)=>{
  if(q.operation==="directed_path"&&!q.targetId)ctx.addIssue({code:"custom",message:"A directed path needs a target ID."});
  if(q.operation!=="directed_path"&&q.targetId)ctx.addIssue({code:"custom",message:"A target ID is only used for a directed path."});
  if(q.operation==="directed_path"&&q.recordType)ctx.addIssue({code:"custom",message:"A record type filter is not used for path traversal."});
});
export type NativeCanvasQuery=z.infer<typeof nativeCanvasQuerySchema>;
const isNative=(n:CanvasSceneNode)=> (n.kind==="native-object"||n.kind==="scientific-object")&&n.verificationStatus==="source"&&n.boundsBasis==="source";
const isExplicit=(e:CanvasSceneEdge)=>e.kind==="relation"&&e.basis==="explicit"&&(
 (e.origin==="native"&&e.verificationStatus==="source")||
 (e.origin==="science"&&(e.verificationStatus==="source"||e.verificationStatus==="derived"))
);
const summarize=(n:CanvasSceneNode)=>({id:n.id,ref:n.ref,recordType:n.recordType,text:n.text?.slice(0,160)??null});
const refEdge=(e:CanvasSceneEdge)=>({id:e.id,from:e.from,to:e.to,sourceRefs:e.sourceRefs.slice(0,4)});

function spatialMatch(a:CanvasSceneNode,b:CanvasSceneNode,op:NativeCanvasQuery["operation"]){
  const A=a.bounds,B=b.bounds;
  switch(op){
    case "left_of":return B.x+B.width<=A.x;
    case "right_of":return B.x>=A.x+A.width;
    case "above":return B.y+B.height<=A.y;
    case "below":return B.y>=A.y+A.height;
    case "overlaps":return B.x<A.x+A.width&&B.x+B.width>A.x&&B.y<A.y+A.height&&B.y+B.height>A.y;
    default:return false;
  }
}
/** Full persisted graph, not the model's bounded text projection. Only recorded topology;
 * a directed connection is not proof of scientific causation. No mutation authority. */
export function queryNativeScene(graph:CanvasSceneGraph,input:unknown){
  const q=nativeCanvasQuerySchema.parse(input);
  const nodes=new Map(graph.nodes.filter(isNative).map(n=>[n.id,n]));
  const anchor=nodes.get(q.anchorId);
  const base={scope:graph.scope,revision:graph.revision,revisionHash:graph.revisionHash,
    operation:q.operation,mutationAuthority:false as const,graphTruncated:graph.truncated};
  if(!anchor)return {...base,status:"unknown_anchor",reason:"Anchor is not a source-backed native object in this scene."};
  const explicit=graph.edges.filter(e=>isExplicit(e)&&nodes.has(e.from)&&nodes.has(e.to))
    .sort((a,b)=>a.id.localeCompare(b.id));
  if(q.operation==="directed_path"){
    const target=nodes.get(q.targetId!);
    if(!target)return {...base,status:"unknown_target"};
    if(anchor.id===target.id)return {...base,status:"unsupported",reason:"Specify two distinct objects for a directed path."};
    const outgoing=new Map<string,CanvasSceneEdge[]>();
    for(const e of explicit){const es=outgoing.get(e.from)??[];es.push(e);outgoing.set(e.from,es);}
    const visited=new Set([anchor.id]),previous=new Map<string,CanvasSceneEdge>(),queue=[anchor.id];
    for(let i=0;i<queue.length&&!visited.has(target.id);i++){
      for(const e of outgoing.get(queue[i])??[]){
        if(visited.has(e.to))continue;
        visited.add(e.to);previous.set(e.to,e);queue.push(e.to);
      }
    }
    if(!visited.has(target.id))return {...base,status:graph.truncated?"unknown":"not_found_in_recorded_graph",
      reason:"No path found through included explicit source-backed relations. This does not rule out unstored or inferred connections."};
    const path=[target.id],edges:CanvasSceneEdge[]=[];
    while(path[path.length-1]!==anchor.id){const e=previous.get(path[path.length-1])!;edges.push(e);path.push(e.from);}
    path.reverse();edges.reverse();
    if(path.length>24)return {...base,status:"path_found_output_limited",hopCount:edges.length,
      reason:"A recorded directed path exists; full path exceeds the output limit."};
    return {...base,status:"path_found",hopCount:edges.length,path:path.map(p=>summarize(nodes.get(p)!)),
      edges:edges.map(refEdge),interpretation:"Recorded topology only; not a scientific causal claim."};
  }
  const matches:CanvasSceneNode[]=[];
  const relationEdges=new Map<string,CanvasSceneEdge[]>();
  if(q.operation==="outgoing"||q.operation==="incoming"){
    for(const e of explicit){
      const match=q.operation==="outgoing"?e.from===anchor.id:e.to===anchor.id;
      if(!match)continue;
      const other=q.operation==="outgoing"?e.to:e.from;
      if(other===anchor.id)continue;
      const refs=relationEdges.get(other)??[];refs.push(e);relationEdges.set(other,refs);
    }
    for(const other of relationEdges.keys())matches.push(nodes.get(other)!);
  }else{
    for(const n of nodes.values())if(n.id!==anchor.id&&spatialMatch(anchor,n,q.operation))matches.push(n);
  }
  const filtered=matches.filter(n=>!q.recordType||n.recordType===q.recordType);
  // Stable, distance-oriented ordering; exact bounds determine inclusion.
  const dist=(n:CanvasSceneNode)=>Math.hypot((n.bounds.x+n.bounds.width/2)-(anchor.bounds.x+anchor.bounds.width/2),
    (n.bounds.y+n.bounds.height/2)-(anchor.bounds.y+anchor.bounds.height/2));
  filtered.sort((a,b)=>dist(a)-dist(b)||a.id.localeCompare(b.id));
  const limit=q.limit??8;
  return {...base,status:filtered.length?"matches":graph.truncated?"unknown":"no_matches_in_recorded_graph",
    anchor:summarize(anchor),matchCount:filtered.length,outputTruncated:filtered.length>limit,
    candidates:filtered.slice(0,limit).map(n=>({...summarize(n),relationEvidence:(relationEdges.get(n.id)??[]).slice(0,3).map(refEdge)})),
    interpretation:"Spatial tests use source bounding boxes; relation tests use explicit recorded topology only."};
}
