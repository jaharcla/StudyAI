
import { z } from "zod";
import { canvasInferenceJson } from "../../canvas-intelligence/groq.js";
import { SourceReference } from "../../document-intelligence/types";

export const CanvasProposalSchema = z.object({
    boardId: z.string(),
    objectId: z.string(),
    patchJson: z.string(),
    reason: z.string(),
});
export type CanvasProposal = z.infer<typeof CanvasProposalSchema>;

export interface CanvasArtifactCapability {
  name: "generate-canvas-artifact";
  description: "Generate an interactive canvas object (diagram, simulation, equation) based on a source span.";
  generateProposal: (context: { sourceRef: SourceReference; concept: string }) => Promise<CanvasProposal>;
}

export const generateCanvasArtifact: CanvasArtifactCapability = {
  name: "generate-canvas-artifact",
  description: "Generate an interactive canvas object (diagram, simulation, equation) based on a source span.",
  generateProposal: async (context) => {
    const prompt = `Generate a scientific canvas artifact for the concept: "${context.concept}". 
    The artifact should be grounded in the source reference provided.
    Return JSON with {boardId: "active-board", objectId: "gen-1", patchJson: "...", reason: "..."}.
    The patchJson should be a stringified JSON representation of the scientific object (e.g., force, equation).`;
    
    return await canvasInferenceJson({
        system: "You are a scientific tutor that creates interactive canvas artifacts for students.",
        prompt: prompt,
        model: process.env.CANVAS_GROQ_MODEL || "openai/gpt-oss-120b"
    }, CanvasProposalSchema);
  }
};
