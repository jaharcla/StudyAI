import { type TeachingScene, teachingSceneSchema } from "./teaching-scene";
import { newId } from "../model";

export type TadpoleImportOptions = {
  boardId: string;
  idFactory?: (prefix: string) => string;
};

export type TadpoleImportResult = {
  scene: TeachingScene;
  warnings: string[];
};

const SUPPORTED_DIAGRAMS = new Set(["graph", "flowchart", "activity"]);
const SUPPORTED_SHAPES = new Set(["box", "process", "action"]);
const ORIENTATION_TO_DIRECTION: Record<string, "down" | "right"> = {
  TB: "down",
  LR: "right",
};

export function importTadpoleGraph(dsl: string, options: TadpoleImportOptions): TadpoleImportResult {
  if (dsl.length > 16_000) throw new Error("Tadpole diagram exceeds import size limit.");
  const factory = options.idFactory ?? ((prefix: string) => newId(prefix));
  const lines = dsl.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);

  if (lines.length === 0) throw new Error("Empty Tadpole diagram.");

  const headerMatch = lines[0].match(/^diagram\s+(\S+)\s+dir=(\S+)$/);
  if (!headerMatch) throw new Error("Missing or malformed diagram header.");
  const [, diagramType, orientation] = headerMatch;
  if (!SUPPORTED_DIAGRAMS.has(diagramType)) throw new Error(`Unsupported diagram type: ${diagramType}.`);
  const direction = ORIENTATION_TO_DIRECTION[orientation];
  if (!direction) throw new Error(`Unsupported orientation: ${orientation}.`);

  const idMap = new Map<string, string>();
  const nodes: Array<{ id: string; label: string; kind: "box" }> = [];
  const edges: Array<{ from: string; to: string }> = [];
  const seenIds = new Set<string>();
  const freshIds = new Set<string>();
  const seenEdges = new Set<string>();

  for (const line of lines.slice(1)) {
    const nodeMatch = line.match(/^node\s+(\S+)\s+(\S+)\s+"([^"]*)"$/);
    if (nodeMatch) {
      const [, rawId, shape, label] = nodeMatch;
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(rawId)) throw new Error("Invalid source node id.");
      if (!SUPPORTED_SHAPES.has(shape)) throw new Error(`Unsupported shape: ${shape}.`);
      if (seenIds.has(rawId)) throw new Error(`Duplicate node id: ${rawId}.`);
      if (label.trim().length === 0 || label.length > 80) throw new Error(`Invalid node label length for ${rawId}.`);
      seenIds.add(rawId);
      const freshId = factory("node");
      if (freshIds.has(freshId)) throw new Error("Imported node ID collision.");
      freshIds.add(freshId);
      idMap.set(rawId, freshId);
      nodes.push({ id: freshId, label, kind: "box" });
      continue;
    }

    const edgeMatch = line.match(/^edge\s+(\S+)\s+(\S+)$/);
    if (edgeMatch) {
      const [, from, to] = edgeMatch;
      const key = JSON.stringify([from, to]);
      if (seenEdges.has(key)) throw new Error("Duplicate directed edge.");
      seenEdges.add(key);
      edges.push({ from, to });
      continue;
    }

    throw new Error(`Unknown or malformed syntax: ${line}`);
  }

  if (nodes.length < 2) throw new Error("A teaching scene requires at least 2 nodes.");
  if (nodes.length > 8) throw new Error("Node count exceeds schema cap of 8.");
  if (edges.length > 10) throw new Error("Edge count exceeds schema cap of 10.");

  const remappedEdges = edges.map((edge) => {
    const from = idMap.get(edge.from);
    const to = idMap.get(edge.to);
    if (!from) throw new Error(`Dangling edge references unknown node: ${edge.from}.`);
    if (!to) throw new Error(`Dangling edge references unknown node: ${edge.to}.`);
    if (from === to) throw new Error("Self edges are not supported.");
    return { from, to };
  });

  const scene = teachingSceneSchema.parse({
    boardId: options.boardId,
    direction,
    nodes,
    edges: remappedEdges,
    reason: "Imported from Tadpole graph DSL (experimental).",
  });

  return {
    scene,
    warnings: ["Original diagram geometry is not preserved; layout reconstructed by StudyAI.", "Model-recognized labels and connections are unverified. Review against the image before applying. Box, process and action nodes are represented as editable boxes."],
  };
}
