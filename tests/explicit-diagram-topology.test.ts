import {describe,expect,it} from "vitest";
import {Store} from "@quickdrawjs/core";
import {compileTeachingScene,teachingSceneSchema} from "../src/canvas/ai/teaching-scene";
import {proposeCanvasAction,approveCanvasProposal} from "../src/canvas/ai/canvas-actions";
import {normalizeCanvasInput} from "../server/canvas-intelligence/input";
import {buildCanvasSceneGraph} from "../server/canvas-intelligence/scene/build";
import {buildCanvasSceneAIContext} from "../src/canvas/ai/scene-context";
import {projectTutorContexts} from "../server/tutor-presentation";
const scope={boardId:"board",courseId:"course",lessonId:"lesson"};
const compile=()=>compileTeachingScene(teachingSceneSchema.parse({boardId:"board",nodes:[{id:"a",label:"Carbon"},{id:"b",label:"Carbon"},{id:"c",label:"Product"}],edges:[{from:"a",to:"c"},{from:"c",to:"b"}],reason:"test"}));
function graph(store:Store){return buildCanvasSceneGraph({input:normalizeCanvasInput({...scope,snapshot:store.getSnapshot()}),scope,revision:1,revisionHash:"revision",snapshotHash:"snapshot"});}
describe("explicit diagram topology",()=>{
 it("preserves directed identities even when labels duplicate and carries them to tutor context",()=>{
  const store=new Store();approveCanvasProposal(store,"board",proposeCanvasAction(store,"board",compile(),1),undefined,1);
  const arrows=store.shapes().filter(s=>s.type==="arrow");
  expect(arrows.map(s=>s.props.connection)).toEqual([{fromId:"a",toId:"c"},{fromId:"c",toId:"b"}]);
  const edges=graph(store).edges.filter(e=>e.kind==="relation");
  expect(edges).toHaveLength(2);
  expect(edges).toEqual(expect.arrayContaining([expect.objectContaining({from:"q:a",to:"q:c",basis:"explicit",origin:"native"}),expect.objectContaining({from:"q:c",to:"q:b",basis:"explicit",origin:"native"})]));
  const context=buildCanvasSceneAIContext(graph(store));
  const rendered=JSON.stringify(projectTutorContexts([{description:"Active canvas scene",value:{scene:context}}],false));
  expect(rendered).toContain("stored directed connection; scientific meaning not verified");
  expect(rendered).toContain('"fromNode":');expect(rendered).toContain('"toNode":');
  store.remove(["c"]);
  expect(graph(store).edges.filter(e=>e.kind==="relation")).toEqual([]);
 });
 it("rejects unknown or self-referential endpoints before applying a proposal",()=>{
  const store=new Store();const action={kind:"createArrow",from:{x:0,y:0},to:{x:30,y:0},connection:{fromId:"a",toId:"b"}};
  expect(()=>proposeCanvasAction(store,"board",{boardId:"board",actions:[action]},1)).toThrow(/Unknown shape/);
  expect(()=>proposeCanvasAction(store,"board",{boardId:"board",actions:[{...action,connection:{fromId:"a",toId:"a"}}]},1)).toThrow(/distinct/);
  expect(store.shapes()).toEqual([]);
 });
});
