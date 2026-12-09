import { parseVisualAsset } from "./visual-assets.js";
import type { ArtifactVisualAsset } from "./visual-assets.js";

interface CuratedIconEntry {
  iconId: string;
  tags: string[];
  description: string;
}

const CURATED_ICONS: readonly CuratedIconEntry[] = [
  { iconId: "atom", tags: ["science", "physics", "chemistry", "molecule"], description: "Atom icon representing atomic structure and chemistry concepts." },
  { iconId: "beaker", tags: ["science", "chemistry", "lab", "experiment"], description: "Beaker icon representing laboratory experiments and chemistry." },
  { iconId: "book-open", tags: ["study", "reading", "course", "textbook"], description: "Open book icon representing study materials and reading." },
  { iconId: "brain", tags: ["study", "cognition", "neuroscience", "memory"], description: "Brain icon representing cognition, memory, and neuroscience." },
  { iconId: "calculator", tags: ["math", "calculation", "study", "arithmetic"], description: "Calculator icon representing mathematical calculations." },
  { iconId: "dna", tags: ["biology", "genetics", "science", "molecule"], description: "DNA double helix icon representing genetics and biology." },
  { iconId: "flask-conical", tags: ["science", "chemistry", "lab", "experiment"], description: "Conical flask icon representing laboratory chemistry experiments." },
  { iconId: "graduation-cap", tags: ["study", "education", "learning", "academic"], description: "Graduation cap icon representing education and academic study." },
  { iconId: "microscope", tags: ["science", "biology", "lab", "research"], description: "Microscope icon representing scientific research and biology." },
  { iconId: "pi", tags: ["math", "pi", "geometry", "constant"], description: "Pi symbol icon representing mathematical constants and geometry." },
  { iconId: "ruler", tags: ["math", "measurement", "geometry", "study"], description: "Ruler icon representing measurement and geometry." },
  { iconId: "sigma", tags: ["math", "summation", "statistics", "study"], description: "Sigma symbol icon representing summation and statistics." },
];

const LIBRARY_ID = "lucide-react";
const LICENSE_ID = "MIT";
const VERSION = "0.563.0";

function buildAsset(entry: CuratedIconEntry): ArtifactVisualAsset {
  return parseVisualAsset({
    assetId: entry.iconId,
    source: "curated",
    provenance: {
      source: "curated",
      libraryId: LIBRARY_ID,
      licenseId: LICENSE_ID,
      attributionText: "Lucide icons (MIT License)",
      version: VERSION,
    },
    altText: entry.description,
    rights: {
      licenseId: LICENSE_ID,
      usageScope: "study-artifact-illustration",
      attributionRequired: false,
      redistributionAllowed: true,
    },
    role: "illustrative",
    loadState: { status: "loaded" },
    labels: [...entry.tags],
  });
}

const CATALOG: readonly ArtifactVisualAsset[] = CURATED_ICONS.map(buildAsset);

export function listCuratedAssets(): ArtifactVisualAsset[] {
  return [...CATALOG];
}

export function searchCuratedAssets(query: string, limit = 4): ArtifactVisualAsset[] {
  const terms = [...new Set(query.toLowerCase().match(/[a-z0-9-]+/g) ?? [])].filter((term) => term.length > 2);
  if (!terms.length) return CATALOG.slice(0, Math.max(0, Math.min(12, limit)));
  return CATALOG
    .map((asset, order) => {
      const haystack = [asset.assetId, asset.altText, ...asset.labels].join(" ").toLowerCase();
      const score = terms.reduce((sum, term) => sum + (haystack.includes(term) ? 1 : 0), 0);
      return { asset, score, order };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, Math.max(0, Math.min(12, limit)))
    .map((item) => item.asset);
}

export function getCuratedIconIds(): string[] {
  return CURATED_ICONS.map((entry) => entry.iconId);
}