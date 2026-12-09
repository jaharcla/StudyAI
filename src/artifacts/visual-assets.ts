import { z } from "zod";

export const VisualAssetSourceSchema = z.enum(["course", "stock", "generated", "curated"]);
export type VisualAssetSource = z.infer<typeof VisualAssetSourceSchema>;

export const VisualAssetRoleSchema = z.enum(["illustrative", "evidence"]);
export type VisualAssetRole = z.infer<typeof VisualAssetRoleSchema>;

export const VisualAssetLoadStateStatusSchema = z.enum(["pending", "loaded", "error"]);
export type VisualAssetLoadStateStatus = z.infer<typeof VisualAssetLoadStateStatusSchema>;

export const VisualAssetFallbackSchema = z.object({
  assetId: z.string().min(1).optional(),
  placeholderKind: z.string().min(1).optional(),
}).strict();
export type VisualAssetFallback = z.infer<typeof VisualAssetFallbackSchema>;

export const VisualAssetLoadStateSchema = z.object({
  status: VisualAssetLoadStateStatusSchema,
  fallback: VisualAssetFallbackSchema.optional(),
}).strict();
export type VisualAssetLoadState = z.infer<typeof VisualAssetLoadStateSchema>;

export const VisualAssetRightsSchema = z.object({
  licenseId: z.string().min(1),
  usageScope: z.string().min(1),
  attributionRequired: z.boolean(),
  redistributionAllowed: z.boolean(),
}).strict();
export type VisualAssetRights = z.infer<typeof VisualAssetRightsSchema>;

export const CourseProvenanceSchema = z.object({
  sourceRef: z.string().min(1),
  pageOrSlide: z.union([z.string().min(1), z.number().int().nonnegative()]),
  retrievalMethod: z.string().min(1),
  confidence: z.number().min(0).max(1),
}).strict();
export type CourseProvenance = z.infer<typeof CourseProvenanceSchema>;

export const StockProvenanceSchema = z.object({
  provider: z.string().min(1),
  licenseId: z.string().min(1),
  attributionText: z.string().min(1),
  fetchUrl: z.string().url(),
  licenseVerifiedAt: z.string().min(1),
}).strict();
export type StockProvenance = z.infer<typeof StockProvenanceSchema>;

export const GeneratedProvenanceSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  prompt: z.string().min(1),
  negativePrompt: z.string().optional(),
  seed: z.union([z.string(), z.number()]).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  egressPolicyId: z.string().min(1),
  generatedAt: z.string().min(1),
}).strict();
export type GeneratedProvenance = z.infer<typeof GeneratedProvenanceSchema>;

export const CuratedProvenanceSchema = z.object({
  libraryId: z.string().min(1),
  licenseId: z.string().min(1),
  attributionText: z.string().min(1),
  version: z.string().min(1),
}).strict();
export type CuratedProvenance = z.infer<typeof CuratedProvenanceSchema>;

export const VisualAssetProvenanceSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("course"), ...CourseProvenanceSchema.shape }).strict(),
  z.object({ source: z.literal("stock"), ...StockProvenanceSchema.shape }).strict(),
  z.object({ source: z.literal("generated"), ...GeneratedProvenanceSchema.shape }).strict(),
  z.object({ source: z.literal("curated"), ...CuratedProvenanceSchema.shape }).strict(),
]);
export type VisualAssetProvenance = z.infer<typeof VisualAssetProvenanceSchema>;

export const ArtifactVisualAssetSchema = z.object({
  assetId: z.string().min(1),
  source: VisualAssetSourceSchema,
  provenance: z.unknown(),
  altText: z.string().trim().min(1),
  caption: z.string().optional(),
  rights: VisualAssetRightsSchema,
  role: VisualAssetRoleSchema,
  loadState: VisualAssetLoadStateSchema,
  courseGrounding: z.object({
    sourceRef: z.string().optional(),
    pageOrSlide: z.union([z.string(), z.number()]).optional(),
    retrievalMethod: z.string().optional(),
    confidence: z.number().min(0).max(1).optional(),
  }).strict().optional(),
  labels: z.array(z.string()).default([]),
  downgradedReason: z.string().optional(),
}).strict().superRefine((asset, ctx) => {
  // provenance must match source
  const provSchema = VisualAssetProvenanceSchema;
  const parsed = provSchema.safeParse({ source: asset.source, ...((asset.provenance as object) ?? {}) });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `provenance: ${issue.message}`, path: ["provenance"] });
    }
  }
});

// Normalization: downgrade invalid course evidence to illustrative with label metadata.
export function normalizeVisualAsset(input: unknown): ArtifactVisualAsset {
  const parsed = ArtifactVisualAssetSchema.parse(input);
  const labels = [...parsed.labels];
  let role = parsed.role;
  let downgradedReason = parsed.downgradedReason;

  if (role === "evidence") {
    const cg = parsed.courseGrounding;
    const hasSourceRef = typeof cg?.sourceRef === "string" && cg.sourceRef.trim().length > 0;
    const hasPage = cg?.pageOrSlide !== undefined && cg.pageOrSlide !== null && String(cg.pageOrSlide).trim().length > 0;
    // also require course provenance
    const prov = parsed.provenance as { source?: string; sourceRef?: string; pageOrSlide?: unknown };
    const provSourceRef = typeof prov?.sourceRef === "string" ? prov.sourceRef.trim() : "";
    const provPage = prov?.pageOrSlide;
    const provHas = prov?.source === "course" && provSourceRef.length > 0 && provPage !== undefined && provPage !== null && String(provPage).trim().length > 0;
    const provenanceMatchesGrounding = provSourceRef === cg?.sourceRef?.trim() && String(provPage) === String(cg?.pageOrSlide);

    if (parsed.source !== "course" || !hasSourceRef || !hasPage || !provHas || !provenanceMatchesGrounding) {
      role = "illustrative";
      downgradedReason = "invalid or missing course evidence; downgraded to illustrative";
      if (!labels.includes("General label")) labels.push("General label");
    }
  }

  // Illustrative non-course assets carry labels.
  if (role === "illustrative" && parsed.source !== "course") {
    if (parsed.source === "generated" && !labels.includes("Generated · not verified")) labels.push("Generated · not verified");
    if (!labels.includes("General label")) labels.push("General label");
  }

  // Normalize provenance to typed shape (strip unknowns already handled by strict schemas).
  const provenanceParsed = VisualAssetProvenanceSchema.parse({ source: parsed.source, ...((parsed.provenance as object) ?? {}) });

  return {
    ...parsed,
    role,
    labels,
    downgradedReason,
    provenance: provenanceParsed,
  };
}

export const ArtifactVisualAssetSchemaNormalized = ArtifactVisualAssetSchema.transform((v) => normalizeVisualAsset(v));
export type ArtifactVisualAsset = ReturnType<typeof normalizeVisualAsset>;

// Validation helpers
export function parseVisualAsset(input: unknown): ArtifactVisualAsset {
  return normalizeVisualAsset(input);
}

export function safeParseVisualAsset(input: unknown): { success: true; data: ArtifactVisualAsset } | { success: false; error: z.ZodError } {
  try {
    return { success: true, data: normalizeVisualAsset(input) };
  } catch (e) {
    if (e instanceof z.ZodError) return { success: false, error: e };
    throw e;
  }
}
EOF
echo done