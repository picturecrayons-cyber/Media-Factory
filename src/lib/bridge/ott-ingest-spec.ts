export type OttIngestKind = "master" | "streaming_copy" | "poster" | "poster_vertical" | "poster_horizontal" | "thumbnail" | "subtitle" | "screener" | "technical" | "censor_certificate";

type OttIngestRule = {
  label: string;
  extensions: readonly string[];
  mimeTypes: readonly string[];
  mimeByExtension: Readonly<Record<string, readonly string[]>>;
};

export const OTT_INGEST_SPEC: Record<OttIngestKind, OttIngestRule> = {
  master: {
    label: "Master Video",
    extensions: [".mp4", ".mov", ".mxf"],
    mimeTypes: ["video/mp4", "video/quicktime", "application/mxf", "video/mxf"],
    mimeByExtension: {
      ".mp4": ["video/mp4"],
      ".mov": ["video/quicktime"],
      ".mxf": ["application/mxf", "video/mxf"],
    },
  },
  streaming_copy: {
    label: "Streaming copy (smaller full film for Loop playback)",
    extensions: [".mp4", ".mov"],
    mimeTypes: ["video/mp4", "video/quicktime"],
    mimeByExtension: {
      ".mp4": ["video/mp4"],
      ".mov": ["video/quicktime"],
    },
  },
  poster: {
    label: "Artwork",
    extensions: [".png", ".jpg", ".jpeg", ".webp"],
    mimeTypes: ["image/png", "image/jpeg", "image/webp"],
    mimeByExtension: {
      ".png": ["image/png"],
      ".jpg": ["image/jpeg"],
      ".jpeg": ["image/jpeg"],
      ".webp": ["image/webp"],
    },
  },
  poster_vertical: {
    label: "Vertical Poster",
    extensions: [".png", ".jpg", ".jpeg", ".webp"],
    mimeTypes: ["image/png", "image/jpeg", "image/webp"],
    mimeByExtension: {
      ".png": ["image/png"],
      ".jpg": ["image/jpeg"],
      ".jpeg": ["image/jpeg"],
      ".webp": ["image/webp"],
    },
  },
  poster_horizontal: {
    label: "Horizontal Artwork",
    extensions: [".png", ".jpg", ".jpeg", ".webp"],
    mimeTypes: ["image/png", "image/jpeg", "image/webp"],
    mimeByExtension: {
      ".png": ["image/png"],
      ".jpg": ["image/jpeg"],
      ".jpeg": ["image/jpeg"],
      ".webp": ["image/webp"],
    },
  },
  thumbnail: {
    label: "Thumbnail",
    extensions: [".png", ".jpg", ".jpeg", ".webp"],
    mimeTypes: ["image/png", "image/jpeg", "image/webp"],
    mimeByExtension: {
      ".png": ["image/png"],
      ".jpg": ["image/jpeg"],
      ".jpeg": ["image/jpeg"],
      ".webp": ["image/webp"],
    },
  },
  subtitle: {
    label: "Subtitle",
    extensions: [".srt", ".vtt", ".ttml", ".xml"],
    mimeTypes: [
      "application/x-subrip",
      "text/srt",
      "text/vtt",
      "application/ttml+xml",
      "application/xml",
      "text/xml",
    ],
    mimeByExtension: {
      ".srt": ["application/x-subrip", "text/srt"],
      ".vtt": ["text/vtt"],
      ".ttml": ["application/ttml+xml", "application/xml", "text/xml"],
      ".xml": ["application/ttml+xml", "application/xml", "text/xml"],
    },
  },
  screener: {
    label: "Trailer / Screener",
    extensions: [".mp4", ".mov", ".mxf"],
    mimeTypes: ["video/mp4", "video/quicktime", "application/mxf", "video/mxf"],
    mimeByExtension: {
      ".mp4": ["video/mp4"],
      ".mov": ["video/quicktime"],
      ".mxf": ["application/mxf", "video/mxf"],
    },
  },
  censor_certificate: {
    label: "Censor Certificate",
    extensions: [".pdf", ".png", ".jpg", ".jpeg"],
    mimeTypes: ["application/pdf", "image/png", "image/jpeg"],
    mimeByExtension: {
      ".pdf": ["application/pdf"],
      ".png": ["image/png"],
      ".jpg": ["image/jpeg"],
      ".jpeg": ["image/jpeg"],
    },
  },
  technical: {
    label: "Technical / Camera Package",
    extensions: [".cube", ".aml", ".xml", ".pkg"],
    mimeTypes: [
      "application/octet-stream",
      "application/xml",
      "text/xml",
      "text/plain",
    ],
    mimeByExtension: {
      ".cube": ["text/plain"],
      ".aml": ["application/octet-stream"],
      ".xml": ["application/xml", "text/xml"],
      ".pkg": ["application/octet-stream"],
    },
  },
};

function extensionOf(filename: string): string {
  const index = filename.lastIndexOf(".");
  return index >= 0 ? filename.slice(index).toLowerCase() : "";
}

export function getOttIngestAccept(kind: OttIngestKind): string {
  const rule = OTT_INGEST_SPEC[kind];
  return [...rule.extensions, ...rule.mimeTypes].join(",");
}

export function validateOttIngestFile(args: {
  kind: OttIngestKind;
  filename: string;
  contentType?: string | null;
}): { ok: true } | { ok: false; message: string } {
  const rule = OTT_INGEST_SPEC[args.kind];
  const extension = extensionOf(args.filename);
  const contentType = (args.contentType ?? "").toLowerCase();

  if (!rule.extensions.includes(extension)) {
    return {
      ok: false,
      message: `${rule.label} must use one of: ${rule.extensions.join(", ")}`,
    };
  }

  if (contentType && contentType !== "application/octet-stream") {
    const allowedForExtension = rule.mimeByExtension[extension] ?? [];
    if (!allowedForExtension.includes(contentType)) {
      return {
        ok: false,
        message: `${rule.label} file type does not match its file extension.`,
      };
    }
  }

  return { ok: true };
}

/** Artwork orientation is strict: vertical kinds need a portrait image,
 * horizontal kinds a landscape image. Never map one into the other slot. */
export function validateArtworkOrientation(args: {
  kind: OttIngestKind;
  width: number;
  height: number;
}): { ok: true } | { ok: false; message: string } {
  const { kind, width, height } = args;
  if (!width || !height) return { ok: true };
  if ((kind === "poster_vertical" || kind === "poster") && width >= height) {
    return {
      ok: false,
      message: `This image is horizontal (${width}×${height}). Vertical poster needs a portrait image (taller than wide, e.g. 480×720). Upload it under Horizontal artwork instead — nothing was uploaded.`,
    };
  }
  if ((kind === "poster_horizontal" || kind === "thumbnail") && width <= height) {
    return {
      ok: false,
      message: `This image is vertical (${width}×${height}). ${OTT_INGEST_SPEC[kind].label} needs a landscape image (wider than tall, e.g. 1280×720). Upload it under Vertical poster instead — nothing was uploaded.`,
    };
  }
  return { ok: true };
}
