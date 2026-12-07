import type { LayoutRect } from "./layout";
type Point = { x: number; y: number };
type Route = { from: Point; to: Point; bend?: number };
const center = (r: LayoutRect): Point => ({ x:r.x+r.width/2, y:r.y+r.height/2 });
const mid = (a: Point,b: Point): Point => ({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const expand = (r:LayoutRect,n:number):LayoutRect => ({x:r.x-n,y:r.y-n,width:r.width+2*n,height:r.height+2*n});
function boundary(r:LayoutRect,dx:number,dy:number):Point {
  const c=center(r), t=Math.min(dx===0?Infinity:r.width/2/Math.abs(dx),dy===0?Infinity:r.height/2/Math.abs(dy));
  return {x:c.x+t*dx,y:c.y+t*dy};
}
function control(a:Point,b:Point,bend:number):Point {
  const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
  return {x:(a.x+b.x)/2-dy/len*bend*2,y:(a.y+b.y)/2+dx/len*bend*2};
}
// Subdivision uses the convex-hull property of a quadratic Bezier. A disjoint
// hull is clear; at the bounded depth an unresolved overlap is rejected.
function touches(a:Point,c:Point,b:Point,r:LayoutRect,depth=0):boolean {
  const xs=[a.x,c.x,b.x],ys=[a.y,c.y,b.y];
  if(Math.max(...xs)<r.x||Math.min(...xs)>r.x+r.width||Math.max(...ys)<r.y||Math.min(...ys)>r.y+r.height)return false;
  if(depth>=10)return true;
  const ac=mid(a,c),cb=mid(c,b),m=mid(ac,cb);
  return touches(a,ac,m,r,depth+1)||touches(m,cb,b,r,depth+1);
}
/** Bounded, deterministic curve search using the native QuickDraw quadratic bend convention.
 * Does not claim globally optimal layout, text-label avoidance or attached-node behavior. */
export function routeTeachingEdge(from:LayoutRect,to:LayoutRect,obstacles:readonly LayoutRect[],viewport:LayoutRect,reverse=false):Route|null {
  const a=center(from),b=center(to),dx=b.x-a.x,dy=b.y-a.y;
  if(Math.hypot(dx,dy)<0.1)return null;
  const facing:[Point,Point]=[boundary(from,dx,dy),boundary(to,-dx,-dy)];
  const ports:Array<[Point,Point]>=[facing];
  for(const [x,y] of [[0,-1],[0,1],[-1,0],[1,0]])ports.push([boundary(from,x,y),boundary(to,x,y)]);
  const blocked=[...obstacles.map(r=>expand(r,8)),expand(from,-1),expand(to,-1)];
  const inView=(p:Point)=>p.x>=viewport.x&&p.y>=viewport.y&&p.x<=viewport.x+viewport.width&&p.y<=viewport.y+viewport.height;
  // Reverse directions use the same positive signed bend, which puts them on
  // opposite physical sides. Never fall back to a coincident straight edge.
  const bends=reverse?[24,40,64,100,160,240,360]:[0,24,-24,40,-40,64,-64,100,-100,160,-160,240,-240,360,-360];
  for(const [start,end] of ports) {
    if(Math.hypot(end.x-start.x,end.y-start.y)<0.1)continue;
    for(const bend of bends){
      const c=control(start,end,bend);
      if(![start,c,end].every(inView))continue;
      if(blocked.some(r=>r.width>0&&r.height>0&&touches(start,c,end,r)))continue;
      return {from:start,to:end,...(bend?{bend}:{})};
    }
  }
  return null;
}
