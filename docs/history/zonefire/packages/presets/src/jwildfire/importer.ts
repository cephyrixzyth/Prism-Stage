import {
  createEmptyVisual,
  type ImportResult,
  type ImportWarning,
  type TransformNode,
} from "@zonefire/core";

const SUPPORTED_VARIATIONS = new Set([
  "linear3D",
  "spherical",
  "julian",
  "juliascope",
  "blur",
  "blur_fine",
  "noise",
  "waves2",
  "cross",
  "disc",
  "fan2",
  "rings2",
  "handkerchief",
  "heart",
  "popcorn2",
]);

/**
 * Minimal JWildfire / Flam3 XML-ish text importer.
 * Full parser will expand; this handles common `<transform>` blocks.
 */
export function importJWildfireFlame(source: string, title?: string): ImportResult {
  const warnings: ImportWarning[] = [];
  const visual = createEmptyVisual(title ?? extractFlameName(source) ?? "Imported Flame");
  visual.sourceFormat = "jwildfire";

  const transformBlocks = [...source.matchAll(/<transform[^>]*>([\s\S]*?)<\/transform>/gi)];

  if (transformBlocks.length === 0) {
    warnings.push({
      code: "NO_TRANSFORMS",
      message: "No <transform> blocks found; using empty visual.",
    });
    return { visual, warnings };
  }

  visual.transforms = transformBlocks.map((match, index) => {
    const block = match[1];
    const variation = readTag(block, "variation") ?? readTag(block, "name") ?? "linear3D";
    if (!SUPPORTED_VARIATIONS.has(variation)) {
      warnings.push({
        code: "UNSUPPORTED_VARIATION",
        message: `Variation "${variation}" may render differently until registered.`,
        path: `transforms[${index}].variation`,
      });
    }

    const params: Record<string, number> = {};
    for (const paramMatch of block.matchAll(/<([a-zA-Z0-9_]+)>([-+0-9.eE]+)<\/\1>/g)) {
      const key = paramMatch[1];
      if (key === "xform" || key === "color" || key === "symmetry") {
        continue;
      }
      params[key] = Number(paramMatch[2]);
    }

    const coefs = parseCoefs(readTag(block, "coefs") ?? "1 0 0 0 1 0");
    const node: TransformNode = {
      id: `xf-${index}`,
      variation,
      params,
      weight: Number(readTag(block, "weight") ?? "1"),
      color: Number(readTag(block, "color") ?? "0"),
      opacity: Number(readTag(block, "opacity") ?? "1"),
      coefs,
    };
    return node;
  });

  const finalCoefs = readTag(source, "final_coefs");
  if (finalCoefs) {
    visual.finalCoefs = parseCoefs(finalCoefs);
  }

  return { visual, warnings };
}

export function extractFlameName(source: string): string | undefined {
  return readTag(source, "name") ?? readTag(source, "flame_name");
}

function readTag(block: string, tag: string): string | undefined {
  const match = block.match(new RegExp(`<${tag}>([^<]+)</${tag}>`, "i"));
  return match?.[1]?.trim();
}

function parseCoefs(raw: string): [number, number, number, number, number, number] {
  const parts = raw.trim().split(/\s+/).map(Number);
  while (parts.length < 6) {
    parts.push(0);
  }
  return [parts[0], parts[1], parts[2], parts[3], parts[4], parts[5]];
}
