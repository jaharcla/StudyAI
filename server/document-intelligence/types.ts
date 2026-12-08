export type DocumentUnitType = "page" | "slide" | "text";

export type ExtractedUnit = {
  type: DocumentUnitType;
  number: number;
  title?: string;
  text: string;
};

export type ExtractedAsset = {
  assetId: string;
  unitType: DocumentUnitType;
  unitNumber: number;
  mimeType: string;
  bytes: Uint8Array;
  altText: string;
  caption: string;
  status: "caption_only" | "unsupported";
};

export type ExtractedDocument = {
  title?: string;
  units: ExtractedUnit[];
  assets?: ExtractedAsset[];
};

export type ImportFile = {
  name: string;
  bytes: Uint8Array;
};

export type SourceReference = {
  documentId: string;
  unitType: DocumentUnitType;
  unitNumber: number;
  chunkIndex: number;
  /** Source-asset row ID for a visual citation; text refs use chunkIndex. */
  assetId?: string;
};
