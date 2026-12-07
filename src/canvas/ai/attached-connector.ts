import { pageBounds, type ShapeRecord } from "@quickdrawjs/core";
import { routeTeachingEdge } from "./teaching-edge-layout";
import type { LayoutRect } from "./layout";

export type AttachedConnectorState =
  | { status: "resolved"; arrow: ShapeRecord; from: ShapeRecord; to: ShapeRecord }
  | { status: "missing"; missing: "from" | "to" | "both" }
  | { status: "unsupported"; reason: string }
  | { status: "no-route" };

export interface AttachedConnectorInput {
  arrow: ShapeRecord;
  shapes: readonly ShapeRecord[];
  obstacles?: readonly ShapeRecord[];
  viewport?: LayoutRect;
}

function isSupportedShape(shape: ShapeRecord): boolean {
  return shape.type === "geo" && shape.props.geo === "rectangle" && (shape.rot ?? 0) === 0 && [shape.x, shape.y, shape.props.w, shape.props.h].every(n => typeof n === "number" && Number.isFinite(n)) && Number(shape.props.w) > 2 && Number(shape.props.h) > 2;
}

function toRect(shape: ShapeRecord): LayoutRect {
  const b = pageBounds(shape);
  return { x: b.x, y: b.y, width: b.w, height: b.h };
}

export function resolveAttachedConnector(input: AttachedConnectorInput): AttachedConnectorState {
  const { arrow, shapes } = input;
  if (arrow.type !== "arrow" || (arrow.rot ?? 0) !== 0) return { status: "unsupported", reason: "shape is not a supported unrotated arrow" };

  const connection = (arrow.props?.connection ?? null) as { fromId?: unknown; toId?: unknown } | null;
  if (!connection || typeof connection.fromId !== "string" || typeof connection.toId !== "string" || !connection.fromId || !connection.toId) {
    return { status: "unsupported", reason: "arrow has no valid stored connection" };
  }
  if (connection.fromId === connection.toId) {
    return { status: "unsupported", reason: "connection endpoints must differ" };
  }

  if (shapes.filter(s => s.id === connection.fromId).length > 1 || shapes.filter(s => s.id === connection.toId).length > 1) return { status: "unsupported", reason: "duplicate endpoint IDs" };
  const from = shapes.find((s) => s.id === connection.fromId);
  const to = shapes.find((s) => s.id === connection.toId);
  const missingFrom = !from;
  const missingTo = !to;
  if (missingFrom && missingTo) return { status: "missing", missing: "both" };
  if (missingFrom) return { status: "missing", missing: "from" };
  if (missingTo) return { status: "missing", missing: "to" };

  if (!isSupportedShape(from!)) return { status: "unsupported", reason: `unsupported from target: ${from!.type}` };
  if (!isSupportedShape(to!)) return { status: "unsupported", reason: `unsupported to target: ${to!.type}` };

  const fromRect = toRect(from!);
  const toRectR = toRect(to!);
  const obstacles = (input.obstacles ?? shapes.filter(s => s.type !== "arrow" && s.type !== "line")).filter(s => s.id !== from!.id && s.id !== to!.id && s.id !== arrow.id).map(toRect);
  if (obstacles.some(r => ![r.x,r.y,r.width,r.height].every(Number.isFinite) || r.width < 0 || r.height < 0)) return { status: "unsupported", reason: "invalid obstacle bounds" };
  const reverse = shapes.some(s => s.type === "arrow" && s.id !== arrow.id && (s.props.connection as {fromId?:unknown;toId?:unknown} | undefined)?.fromId === connection.toId && (s.props.connection as {fromId?:unknown;toId?:unknown} | undefined)?.toId === connection.fromId);
  const viewport = input.viewport ?? { x: -1e9, y: -1e9, width: 2e9, height: 2e9 };

  const route = routeTeachingEdge(fromRect, toRectR, obstacles, viewport, reverse);
  if (!route) return { status: "no-route" };

  const next: ShapeRecord = {
    ...arrow,
    props: {
      ...arrow.props,
      dx: route.to.x - route.from.x,
      dy: route.to.y - route.from.y,
      bend: route.bend ?? 0,
      connection: { fromId: connection.fromId, toId: connection.toId },
    },
    x: route.from.x,
    y: route.from.y,
  };

  return { status: "resolved", arrow: next, from: from!, to: to! };
}
