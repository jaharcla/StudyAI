import { describe, it, expect } from "vitest";
import type { ShapeRecord } from "@quickdrawjs/core";
import { resolveAttachedConnector } from "../src/canvas/ai/attached-connector";

function shape(id: string, type: "geo" | "arrow", props: Record<string, unknown> = {}, rot = 0, x = 0, y = 0): ShapeRecord {
  return { id, typeName: "shape", type, x, y, rot, z: 1, props };
}

describe("attached-connector", () => {
  it("resolves move", () => {
    const from = shape("a", "geo", { geo: "rectangle", w: 40, h: 30, color: "black", size: "m" }, 0, 10, 10);
    const to = shape("b", "geo", { geo: "rectangle", w: 40, h: 30, color: "black", size: "m" }, 0, 200, 10);
    const arrow = shape("ar", "arrow", { dx: 10, dy: 0, bend: 0, color: "black", size: "m", connection: { fromId: "a", toId: "b" } }, 0, 10, 10);
    const r = resolveAttachedConnector({ arrow, shapes: [from, to, arrow] });
    expect(r.status).toBe("resolved");
    if (r.status === "resolved") {
      expect(r.arrow.id).toBe("ar");
      expect(r.arrow.x).toBe(50);
      expect(r.arrow.y).toBe(25);
      expect(r.arrow.props.dx).toBe(150);
      const moved=resolveAttachedConnector({arrow:r.arrow,shapes:[{...from,props:{...from.props,w:80}}, {...to,x:300},r.arrow]});
      expect(moved.status).toBe("resolved");
      if(moved.status==="resolved") { expect(moved.arrow.x).toBe(90); expect(moved.arrow.props.dx).toBe(210); }
      expect(r.arrow.props.connection).toEqual({ fromId: "a", toId: "b" });
    }
  });

  it("missing target", () => {
    const from = shape("a", "geo", { geo: "rectangle", w: 40, h: 30, color: "black", size: "m" });
    const arrow = shape("ar", "arrow", { dx: 10, dy: 0, bend: 0, color: "black", size: "m", connection: { fromId: "a", toId: "b" } });
    const r = resolveAttachedConnector({ arrow, shapes: [from, arrow] });
    expect(r.status).toBe("missing");
    if (r.status === "missing") expect(r.missing).toBe("to");
  });

  it("invalid ids", () => {
    const arrow = shape("ar", "arrow", { dx: 10, dy: 0, bend: 0, color: "black", size: "m", connection: { fromId: "", toId: "b" } });
    const r = resolveAttachedConnector({ arrow, shapes: [arrow] });
    expect(r.status).toBe("unsupported");
  });

  it("rejects rotated", () => {
    const from = shape("a", "geo", { geo: "rectangle", w: 40, h: 30, color: "black", size: "m" }, 0.5);
    const to = shape("b", "geo", { geo: "rectangle", w: 40, h: 30, color: "black", size: "m" });
    const arrow = shape("ar", "arrow", { dx: 10, dy: 0, bend: 0, color: "black", size: "m", connection: { fromId: "a", toId: "b" } });
    const r = resolveAttachedConnector({ arrow, shapes: [from, to, arrow] });
    expect(r.status).toBe("unsupported");
  });

  it("no mutation", () => {
    const from = shape("a", "geo", { geo: "rectangle", w: 40, h: 30, color: "black", size: "m" }, 0, 10, 10);
    const to = shape("b", "geo", { geo: "rectangle", w: 40, h: 30, color: "black", size: "m" }, 0, 200, 10);
    const arrow = shape("ar", "arrow", { dx: 10, dy: 0, bend: 0, color: "black", size: "m", connection: { fromId: "a", toId: "b" } }, 0, 10, 10);
    const before = JSON.stringify(arrow);
    resolveAttachedConnector({ arrow, shapes: [from, to, arrow] });
    expect(JSON.stringify(arrow)).toBe(before);
  });

  it("curved geometry produces bend", () => {
    const from = shape("a", "geo", { geo: "rectangle", w: 40, h: 30, color: "black", size: "m" }, 0, 10, 10);
    const to = shape("b", "geo", { geo: "rectangle", w: 40, h: 30, color: "black", size: "m" }, 0, 200, 10);
    const mid = shape("m", "geo", { geo: "rectangle", w: 40, h: 30, color: "black", size: "m" }, 0, 105, 10);
    const arrow = shape("ar", "arrow", { dx: 10, dy: 0, bend: 0, color: "black", size: "m", connection: { fromId: "a", toId: "b" } }, 0, 10, 10);
    const r = resolveAttachedConnector({ arrow, shapes: [from, to, mid, arrow], obstacles: [mid] });
    expect(r.status).toBe("resolved");
    if (r.status === "resolved") {
      expect(Math.abs(Number(r.arrow.props.bend))).toBeGreaterThan(0);
      const straight=resolveAttachedConnector({arrow:r.arrow,shapes:[from,to,r.arrow]});
      expect(straight.status).toBe("resolved");
      if(straight.status==="resolved")expect(straight.arrow.props.bend).toBe(0);
      const rev={...arrow,id:"reverse",props:{...arrow.props,connection:{fromId:"b",toId:"a"}}};
      const forward=resolveAttachedConnector({arrow,shapes:[from,to,arrow,rev]});
      const reverse=resolveAttachedConnector({arrow:rev,shapes:[from,to,arrow,rev]});
      for(const resolved of [forward,reverse]) { expect(resolved.status).toBe("resolved"); if(resolved.status==="resolved")expect(resolved.arrow.props.bend).toBeGreaterThan(0); }
    }
  });
  it("rejects nonrectangular, duplicate and impossible endpoints",()=>{
    const a=shape("a","geo",{geo:"rectangle",w:40,h:30},0,0,0);
    const b=shape("b","geo",{geo:"rectangle",w:40,h:30},0,200,0);
    const arrow=shape("arr","arrow",{dx:160,dy:0,bend:0,connection:{fromId:"a",toId:"b"}});
    expect(resolveAttachedConnector({arrow,shapes:[a,{...b,props:{...b.props,geo:"ellipse"}}]}).status).toBe("unsupported");
    expect(resolveAttachedConnector({arrow,shapes:[a,a,b]}).status).toBe("unsupported");
    expect(resolveAttachedConnector({arrow,shapes:[a,{...b,x:0}]}).status).toBe("no-route");
  });
});
