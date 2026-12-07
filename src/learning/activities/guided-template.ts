import { ActivitySpecSchema, type ActivitySpec } from "./contracts";

export function makeGuidedActivitySpec(courseId: string, lessonId: string, domain: "force" | "graph", source: { sourceRef: string; excerpt: string }): ActivitySpec {
    const refs = [{ sourceRef: source.sourceRef, excerpt: source.excerpt }];
    const base = { schemaVersion: 1, version: 1, courseId, lessonId, objectives: [{ id: domain === "force" ? "motion-model" : "linear-graphs", concept: domain === "force" ? "net force, acceleration, and velocity-time graphs" : "linear graph interpretation", text: domain === "force" ? "Relate signed horizontal forces and mass to acceleration, velocity, and a velocity-time graph." : "Interpret the slope, intercept, or predicted value of a linear graph.", sourceRefs: refs }] };
    const spec = domain === "force" ? {
      ...base, id: "force-motion", title: "Force and motion", description: "Adjust the one-dimensional model, predict its motion, and read the linked velocity-time graph.",
      artifacts: [
        { id: "velocity-time", capabilityId: "canvas.linear-graph", config: { slope: 3, intercept: 3, xRange: [0, 5], xLabel: "time (s)", yLabel: "velocity (m/s)", position: { x: 145, y: 220 }, equationPosition: { x: 145, y: 30 } }, editablePaths: ["equation.variables", "equation.mathWorkspace.parameters"] },
        { id: "mass", capabilityId: "canvas.measurement", config: { label: "Mass", value: 2, units: "kg", position: { x: 60, y: 100 } }, editablePaths: ["object.value"] },
        { id: "initial-velocity", capabilityId: "canvas.vector", config: { label: "Initial velocity", components: [3, 0, 0], units: "m/s", position: { x: 60, y: 280 } }, editablePaths: ["object.components"] },
        { id: "force-right", capabilityId: "canvas.force-vector", config: { label: "Applied force", components: [8, 0, 0], units: "N", position: { x: 250, y: 100 } }, editablePaths: ["object.components"] },
        { id: "force-left", capabilityId: "canvas.force-vector", config: { label: "Opposing force", components: [-2, 0, 0], units: "N", position: { x: 250, y: 280 } }, editablePaths: ["object.components"] },
      ],
      checkers: [
        { id: "acceleration", capabilityId: "physics.force-motion", config: { mode: "acceleration", massArtifactId: "mass", forceArtifactIds: ["force-right", "force-left"], tolerance: 0.01 } },
        { id: "velocity-at-time", capabilityId: "physics.force-motion", config: { mode: "velocity-after-time", massArtifactId: "mass", velocityArtifactId: "initial-velocity", forceArtifactIds: ["force-right", "force-left"], timeSeconds: 2, tolerance: 0.01 } },
        { id: "graph-slope", capabilityId: "physics.force-motion", config: { mode: "velocity-time-graph", graphMode: "slope", massArtifactId: "mass", velocityArtifactId: "initial-velocity", forceArtifactIds: ["force-right", "force-left"], graphArtifactId: "velocity-time", tolerance: 0.01 } },
        { id: "graph-intercept", capabilityId: "physics.force-motion", config: { mode: "velocity-time-graph", graphMode: "intercept", massArtifactId: "mass", velocityArtifactId: "initial-velocity", forceArtifactIds: ["force-right", "force-left"], graphArtifactId: "velocity-time", tolerance: 0.01 } },
      ],
      tasks: [
        { id: "predict-acceleration", objectiveId: "motion-model", prompt: "Use the signed horizontal forces and mass to predict acceleration in m/s².", checkerId: "acceleration", artifactIds: ["mass", "force-right", "force-left"], hints: ["Add the signed horizontal force components.", "Divide the net force by the mass."], assessment: { mastery: "bkt" } },
        { id: "predict-velocity", objectiveId: "motion-model", prompt: "Using the current model, predict velocity after 2 seconds in m/s.", checkerId: "velocity-at-time", artifactIds: ["mass", "initial-velocity", "force-right", "force-left"], hints: ["Find acceleration from the current forces first.", "Use final velocity = initial velocity + acceleration × time."], assessment: { mastery: "bkt" } },
        { id: "match-graph-slope", objectiveId: "motion-model", prompt: "Update the linked graph so its slope matches the current force model, then enter that slope in m/s².", checkerId: "graph-slope", artifactIds: ["mass", "initial-velocity", "force-right", "force-left", "velocity-time"], hints: ["The slope of a velocity-time graph is acceleration.", "Set the graph parameter m to the net force divided by mass."], assessment: { mastery: "bkt" } },
        { id: "match-graph-intercept", objectiveId: "motion-model", prompt: "Make the graph's y-intercept match the current initial velocity, then enter the intercept in m/s.", checkerId: "graph-intercept", artifactIds: ["mass", "initial-velocity", "force-right", "force-left", "velocity-time"], hints: ["The y-intercept is the velocity when time is zero.", "Set the graph parameter b to the initial velocity vector's x component."], assessment: { mastery: "bkt" } },
      ], interactions: { allowMove: true, allowDrawing: false },
    } : {
      ...base, id: "linear-graph-interpretation", title: "Interpret a linear graph", description: "Explore a Math.js-backed function and interpret its graph.",
      artifacts: [{ id: "line", capabilityId: "canvas.linear-graph", config: { slope: 2, intercept: 3, xRange: [-5, 5], xLabel: "x", yLabel: "y", position: { x: 250, y: 240 }, equationPosition: { x: 145, y: 50 } }, editablePaths: ["equation.variables", "equation.mathWorkspace.parameters"] }],
      checkers: [{ id: "interpretation", capabilityId: "math.graph-interpretation", config: { mode: "slope", graphArtifactId: "line", atX: 0, tolerance: 0.01 } }],
      tasks: [{ id: "read-slope", objectiveId: "linear-graphs", prompt: "What is the slope of the current linked graph?", checkerId: "interpretation", artifactIds: ["line"], hints: ["Use the linked equation or compare rise with run."], assessment: { mastery: "bkt" } }],
      interactions: { allowMove: true, allowDrawing: false },
    };
    return ActivitySpecSchema.parse(spec);
  }
