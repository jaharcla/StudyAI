import captured from "./fixtures/tadpole-colab-round01.json";
import { describe, it, expect } from "vitest";
import { importTadpoleGraph } from "../src/canvas/ai/tadpole-import";

describe("tadpole import", () => {
  const dsl = `diagram graph dir=TB
node n1 box "Glucose"
node n2 box "Pyruvate"
node n3 box "Lactate"
node n4 box "Acetyl CoA"
edge n1 n2
edge n2 n3
edge n2 n4`;

  it("parses captured output into a TeachingScene", () => {
    const result = importTadpoleGraph(dsl, { boardId: "b1" });
    expect(result.scene.boardId).toBe("b1");
    expect(result.scene.direction).toBe("down");
    expect(result.scene.nodes).toHaveLength(4);
    expect(result.scene.edges).toHaveLength(3);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("remaps ids to fresh collision-resistant ids", () => {
    const result = importTadpoleGraph(dsl, { boardId: "b1" });
    expect(result.scene.nodes.every((n) => n.id.startsWith("node-"))).toBe(true);
    expect(result.scene.nodes.map((n) => n.label)).toEqual(["Glucose", "Pyruvate", "Lactate", "Acetyl CoA"]);
  });

  it("handles branching and cycles", () => {
    const cyclic = `diagram flowchart dir=LR
node a process "A"
node b process "B"
edge a b
edge b a`;
    const result = importTadpoleGraph(cyclic, { boardId: "b1" });
    expect(result.scene.edges).toHaveLength(2);
    expect(result.scene.direction).toBe("right");
  });

  it("rejects malformed quotes", () => {
    const bad = `diagram graph dir=TB
node n1 box "Glucose
node n2 box "Pyruvate"
edge n1 n2`;
    expect(() => importTadpoleGraph(bad, { boardId: "b1" })).toThrow();
  });

  it("rejects duplicate ids", () => {
    const bad = `diagram graph dir=TB
node n1 box "A"
node n1 box "B"
edge n1 n1`;
    expect(() => importTadpoleGraph(bad, { boardId: "b1" })).toThrow(/Duplicate/);
  });

  it("rejects dangling edges", () => {
    const bad = `diagram graph dir=TB
node n1 box "A"
node n2 box "B"
edge n1 n3`;
    expect(() => importTadpoleGraph(bad, { boardId: "b1" })).toThrow(/Dangling/);
  });

  it("rejects unknown syntax", () => {
    const bad = `diagram graph dir=TB
node n1 box "A"
node n2 box "B"
foo bar`;
    expect(() => importTadpoleGraph(bad, { boardId: "b1" })).toThrow(/Unknown/);
  });

  it("rejects unsupported shape", () => {
    const bad = `diagram graph dir=TB
node n1 circle "A"
node n2 box "B"
edge n1 n2`;
    expect(() => importTadpoleGraph(bad, { boardId: "b1" })).toThrow(/Unsupported shape/);
  });

  it("rejects unsupported orientation", () => {
    const bad = `diagram graph dir=RL
node n1 box "A"
node n2 box "B"
edge n1 n2`;
    expect(() => importTadpoleGraph(bad, { boardId: "b1" })).toThrow(/Unsupported orientation/);
  });

  it("rejects missing node (too few)", () => {
    const bad = `diagram graph dir=TB
node n1 box "A"`;
    expect(() => importTadpoleGraph(bad, { boardId: "b1" })).toThrow();
  });

  it("rejects ID collisions via factory determinism", () => {
    expect(() => importTadpoleGraph(dsl, { boardId: "b1", idFactory: () => "same-id" })).toThrow();
  });
});

 describe("captured Tadpole 0.8B outputs", () => {
  it("converts supported orientations and refuses the unsupported bottom-to-top orientation", () => {
    let accepted=0, rejected=0;
    for (const item of captured) {
      if (item.raw.startsWith("diagram flowchart dir=BT")) {
        expect(() => importTadpoleGraph(item.raw, {boardId:"test"})).toThrow(/Unsupported orientation/);
        rejected++;
      } else {
        const {scene}=importTadpoleGraph(item.raw, {boardId:"test"});
        expect(scene.nodes.length).toBe(item.raw.split("\n").filter(line=>line.startsWith("node ")).length);
        expect(scene.edges.length).toBe(item.raw.split("\n").filter(line=>line.startsWith("edge ")).length);
        accepted++;
      }
    }
    expect([accepted,rejected]).toEqual([4,1]);
  });
  it("refuses duplicate edges and oversized inputs", () => {
    const base='diagram graph dir=LR\nnode a box "A"\nnode b box "B"\nedge a b';
    expect(()=>importTadpoleGraph(base+'\nedge a b',{boardId:"test"})).toThrow(/Duplicate directed edge/);
    expect(()=>importTadpoleGraph('x'.repeat(16001),{boardId:"test"})).toThrow(/size limit/);
  });
});
