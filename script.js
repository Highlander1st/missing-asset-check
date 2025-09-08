// UEFN Missing Asset Checker - script.js
// - canonicalizes /Game/... matches
// - extracts assets per actor block (Begin Actor ... End Actor)
// - finds missing assets (Before minus After)
// - excludes assets only referenced by actors that are themselves missing
// - outputs grouped flat list: TextureData, Actors, Materials, Meshes, Others

// Helpers
function canonicalizeAsset(raw) {
  if (!raw) return raw;
  // strip surrounding quotes or trailing punctuation
  let s = raw.replace(/^['"]+|['",\)\;]+$/g, "").trim();

  // If there is no '.' (no asset-name part), return s as-is
  if (!s.includes(".")) {
    return s;
  }

  // Split at first dot only
  const firstDot = s.indexOf(".");
  const main = s.substring(0, firstDot);      // e.g. /Game/.../AssetName
  const rest = s.substring(firstDot + 1);     // e.g. AssetName or AssetName.Default__AssetName_C or 1

  // If rest is purely numeric (like ".1"), return main (strip numeric suffix)
  if (/^\d+$/.test(rest)) {
    return main;
  }

  // Take the first token after the first dot (before any further dots)
  const secondToken = rest.split(".")[0];

  // clean secondToken: remove Default__ prefix and trailing _C
  let secondClean = secondToken.replace(/^Default__/, "").replace(/_C$/, "");

  // If secondClean is empty for some reason, fallback to main
  if (!secondClean) return main;

  return `${main}.${secondClean}`;
}

function findAllMatches(text, regex) {
  const out = [];
  let m;
  while ((m = regex.exec(text)) !== null) {
    out.push(m[0]);
  }
  return out;
}

// Parse all actor blocks in text and return an array of blocks:
// { classRaw, classCanonical, lines, assets:Set(...) }
function parseActorBlocks(text) {
  const lines = text.split(/\r?\n/);
  const blocks = [];
  let inActor = false;
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    const trimmed = L.trim();
    if (!inActor && trimmed.startsWith("Begin Actor")) {
      inActor = true;
      current = { headerLine: L, lines: [L], assets: new Set(), classRaw: null, classCanonical: null };
      // try to extract Class=... from header line
      const classMatch = L.match(/Class=([^ ]+)/);
      if (classMatch) {
        current.classRaw = classMatch[1].trim();
        current.classCanonical = canonicalizeAsset(current.classRaw);
      } else {
        current.classRaw = null;
        current.classCanonical = null;
      }
      continue;
    }
    if (inActor) {
      current.lines.push(L);
      if (trimmed.startsWith("End Actor")) {
        // finish actor block
        // extract all /Game/... matches inside block
        const blockText = current.lines.join("\n");
        const matches = findAllMatches(blockText, /\/Game\/[^\s"']+/g);
        matches.forEach(m => current.assets.add(canonicalizeAsset(m)));
        blocks.push(current);
        current = null;
        inActor = false;
      }
    }
  }
  return blocks;
}

function extractGlobalAssetsOutsideBlocks(text, blocks) {
  // remove each block text from the big text to get outside text
  let working = text;
  // Remove actor blocks by replacing with placeholder
  blocks.forEach(b => {
    const blockText = b.lines.join("\n");
    // Use simple replace - if duplicates exist it will remove first occurrence(s) only which is fine
    working = working.replace(blockText, "");
  });
  // find matches in working text
  const outsideMatches = findAllMatches(working, /\/Game\/[^\s"']+/g);
  // canonicalize and dedupe
  const set = new Set(outsideMatches.map(m => canonicalizeAsset(m)));
  return set;
}

function arrayDiff(a, bSet) {
  return a.filter(x => !bSet.has(x));
}

function uniqueSorted(arr) {
  return Array.from(new Set(arr)).sort();
}

document.getElementById("compareButton").addEventListener("click", () => {
  const beforeText = document.getElementById("beforeBox").value || "";
  const afterText = document.getElementById("afterBox").value || "";

  if (!beforeText || !afterText) {
    alert("Please paste both BEFORE and AFTER text.");
    return;
  }

  // Parse actor blocks from before and after to get actor classes and per-actor assets
  const beforeBlocks = parseActorBlocks(beforeText);
  const afterBlocks = parseActorBlocks(afterText);

  const beforeActorClasses = new Set(beforeBlocks.map(b => b.classCanonical).filter(Boolean));
  const afterActorClasses = new Set(afterBlocks.map(b => b.classCanonical).filter(Boolean));

  // Global assets (canonicalized)
  const beforeAllMatches = findAllMatches(beforeText, /\/Game\/[^\s"']+/g).map(canonicalizeAsset);
  const afterAllMatches = findAllMatches(afterText, /\/Game\/[^\s"']+/g).map(canonicalizeAsset);

  const beforeSet = new Set(beforeAllMatches);
  const afterSet = new Set(afterAllMatches);

  // Missing assets globally
  const missingAssets = uniqueSorted([...beforeSet].filter(x => !afterSet.has(x)));

  // Build asset -> set of actorClasses that reference it (based on beforeBlocks)
  const assetToActorClasses = {}; // map asset -> Set(classCanonical)
  beforeBlocks.forEach(block => {
    const cls = block.classCanonical || "(unknown)";
    block.assets.forEach(asset => {
      if (!assetToActorClasses[asset]) assetToActorClasses[asset] = new Set();
      assetToActorClasses[asset].add(cls);
    });
  });

  // Also mark which assets are present outside actor blocks
  const outsideSet = extractGlobalAssetsOutsideBlocks(beforeText, beforeBlocks); // Set of canonical assets outside actors

  // Identify missing actors (present in before but not in after)
  const missingActors = [...beforeActorClasses].filter(x => x && !afterActorClasses.has(x));

  const missingActorsSet = new Set(missingActors);

  // Now filter missing assets: exclude any texture/material that ONLY appears inside missing actors
  const textureData = [];
  const materials = [];
  const meshes = [];
  const actors = [];
  const others = [];

  missingAssets.forEach(asset => {
    // categorize
    const isTextureData = asset.toLowerCase().includes("/texturedata/");
    const isMaterial = asset.toLowerCase().includes("/materials/") || asset.toLowerCase().includes("material");
    const isMesh = asset.toLowerCase().includes("/meshes/") || asset.match(/\/Game\/.*\.[A-Za-z0-9_]+_C?$/) && !asset.endsWith("_C") && asset.toLowerCase().includes("sm_") ? true : asset.toLowerCase().includes("/staticmesh") || asset.toLowerCase().includes("/meshes/");
    // Actor detection: if it's in the before actor classes set
    const isActor = beforeActorClasses.has(asset);

    // Determine whether this asset is referenced outside actor blocks at all
    const seenOutside = outsideSet.has(asset);

    // Determine which actor classes refer to this asset
    const referringActorClasses = assetToActorClasses[asset] ? Array.from(assetToActorClasses[asset]) : [];

    // If asset is a texture/material and it only appears inside actors that are missing -> exclude
    let onlyInMissingActors = false;
    if ((isTextureData || isMaterial) && referringActorClasses.length > 0) {
      // If every referring actor class is missing (and asset not seenOutside) => onlyInMissingActors true
      const allReferringMissing = referringActorClasses.every(c => missingActorsSet.has(c));
      if (allReferringMissing && !seenOutside) {
        onlyInMissingActors = true;
      }
    }

    if (onlyInMissingActors) {
      // skip it
      return;
    }

    if (isTextureData) textureData.push(asset);
    else if (isActor) actors.push(asset);
    else if (isMaterial) materials.push(asset);
    else if (isMesh) meshes.push(asset);
    else others.push(asset);
  });

  // Make sure actor entries are canonicalized to keep consistent form: e.g. /Game/path/Asset.Asset
  // (missingActors set already contains canonical actor class names found from Actor blocks.)
  // Some missing actors may exist in missingAssets as well - combine both sources uniquely.
  const actorCandidatesFromMissingAssets = actors.slice(); // already canonicalized
  // Add any missingActors (from actor classes list) that aren't already included
  missingActors.forEach(a => {
    if (!actorCandidatesFromMissingAssets.includes(a)) actorCandidatesFromMissingAssets.push(a);
  });

  // Prepare final grouped flat list: TextureData, Actors, Materials, Meshes, Others
  const finalList = [
    ...uniqueSorted(textureData),
    ...uniqueSorted(actorCandidatesFromMissingAssets),
    ...uniqueSorted(materials),
    ...uniqueSorted(meshes),
    ...uniqueSorted(others)
  ];

  const resultText = finalList.length ? finalList.join("\n") : "No missing assets found.";

  document.getElementById("outputBox").value = resultText;
});

// Copy function (reusable)
function copyField(id) {
  const field = document.getElementById(id);
  if (!field) return;
  const text = field.value || "";
  if (!text) return;
  navigator.clipboard.writeText(text).catch(err => {
    console.error("Clipboard error:", err);
  });
}
