let exclusionSet = new Set();

// -----------------
// Helper functions
// -----------------

function canonicalizeAsset(raw) {
  if (!raw) return raw;
  let s = raw.replace(/^['"]+|['",\)\;]+$/g, "").trim();

  if (!s.includes(".")) return s;

  const firstDot = s.indexOf(".");
  const main = s.substring(0, firstDot);
  const rest = s.substring(firstDot + 1);

  if (/^\d+$/.test(rest)) return main; // strip numeric suffix

  const secondToken = rest.split(".")[0];
  let secondClean = secondToken.replace(/^Default__/, "").replace(/_C$/, "");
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
      current = { lines: [L], assets: new Set(), classCanonical: null };
      const classMatch = L.match(/Class=([^ ]+)/);
      if (classMatch) {
        current.classCanonical = canonicalizeAsset(classMatch[1].trim());
      }
      continue;
    }
    if (inActor) {
      current.lines.push(L);
      if (trimmed.startsWith("End Actor")) {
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
  let working = text;
  blocks.forEach(b => {
    const blockText = b.lines.join("\n");
    working = working.replace(blockText, "");
  });
  const outsideMatches = findAllMatches(working, /\/Game\/[^\s"']+/g);
  return new Set(outsideMatches.map(m => canonicalizeAsset(m)));
}

function uniqueSorted(arr) {
  return Array.from(new Set(arr)).sort();
}

// -----------------
// Ruleset Loader
// -----------------
document.getElementById("rulesFile").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(ev) {
    try {
      const rules = JSON.parse(ev.target.result);
      exclusionSet = new Set(
        rules.map(r => canonicalizeAsset(r.old)).filter(Boolean)
      );
      alert(`Ruleset loaded. ${exclusionSet.size} exclusions will be applied.`);
    } catch (err) {
      console.error("Invalid rules file", err);
      alert("Failed to parse rules JSON.");
    }
  };
  reader.readAsText(file);
});

// -----------------
// Main Compare Logic
// -----------------
document.getElementById("compareButton").addEventListener("click", () => {
  const beforeText = document.getElementById("beforeBox").value || "";
  const afterText = document.getElementById("afterBox").value || "";

  if (!beforeText || !afterText) {
    alert("Please paste both BEFORE and AFTER text.");
    return;
  }

  const beforeBlocks = parseActorBlocks(beforeText);
  const afterBlocks = parseActorBlocks(afterText);

  const beforeActorClasses = new Set(beforeBlocks.map(b => b.classCanonical).filter(Boolean));
  const afterActorClasses = new Set(afterBlocks.map(b => b.classCanonical).filter(Boolean));

  const beforeAllMatches = findAllMatches(beforeText, /\/Game\/[^\s"']+/g).map(canonicalizeAsset);
  const afterAllMatches = findAllMatches(afterText, /\/Game\/[^\s"']+/g).map(canonicalizeAsset);

  const beforeSet = new Set(beforeAllMatches);
  const afterSet = new Set(afterAllMatches);

  const missingAssets = uniqueSorted([...beforeSet].filter(x => !afterSet.has(x)));

  const assetToActorClasses = {};
  beforeBlocks.forEach(block => {
    const cls = block.classCanonical || "(unknown)";
    block.assets.forEach(asset => {
      if (!assetToActorClasses[asset]) assetToActorClasses[asset] = new Set();
      assetToActorClasses[asset].add(cls);
    });
  });

  const outsideSet = extractGlobalAssetsOutsideBlocks(beforeText, beforeBlocks);
  const missingActors = [...beforeActorClasses].filter(x => x && !afterActorClasses.has(x));
  const missingActorsSet = new Set(missingActors);

  const textureData = [];
  const materials = [];
  const meshes = [];
  const actors = [];
  const others = [];

  missingAssets.forEach(asset => {
    if (exclusionSet.has(asset)) return;

    const isTextureData = asset.toLowerCase().includes("/texturedata/");
    const isMaterial = asset.toLowerCase().includes("/materials/") || asset.toLowerCase().includes("material");
    const isMesh = asset.toLowerCase().includes("/meshes/");
    const isActor = beforeActorClasses.has(asset);

    const seenOutside = outsideSet.has(asset);
    const referringActorClasses = assetToActorClasses[asset] ? Array.from(assetToActorClasses[asset]) : [];

    let onlyInMissingActors = false;
    if ((isTextureData || isMaterial) && referringActorClasses.length > 0) {
      const allReferringMissing = referringActorClasses.every(c => missingActorsSet.has(c));
      if (allReferringMissing && !seenOutside) {
        onlyInMissingActors = true;
      }
    }

    if (onlyInMissingActors) return;

    if (isTextureData) textureData.push(asset);
    else if (isActor) actors.push(asset);
    else if (isMaterial) materials.push(asset);
    else if (isMesh) meshes.push(asset);
    else others.push(asset);
  });

  const actorCandidates = [...actors];
  missingActors.forEach(a => {
    if (!actorCandidates.includes(a)) actorCandidates.push(a);
  });

  const finalList = [
    ...uniqueSorted(textureData),
    ...uniqueSorted(actorCandidates),
    ...uniqueSorted(materials),
    ...uniqueSorted(meshes),
    ...uniqueSorted(others)
  ];

  document.getElementById("outputBox").value =
    finalList.length ? finalList.join("\n") : "No missing assets found.";
});

// -----------------
// Copy Helper
// -----------------
function copyField(id) {
  const field = document.getElementById(id);
  if (field && field.value) {
    navigator.clipboard.writeText(field.value).catch(err => {
      console.error("Clipboard error:", err);
    });
  }
}
