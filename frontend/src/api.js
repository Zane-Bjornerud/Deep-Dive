const RAW_BASE = import.meta.env.VITE_API_URL || "http://localhost:8080";
export const API_BASE = RAW_BASE.replace(/\/+$/, "");

export function cacheKeyFor(topic, parentPath = []) {
  const cleanTopic = (topic || "").trim();
  const cleanPath = (parentPath || []).map((p) => p.trim()).filter(Boolean);
  return [...cleanPath, cleanTopic].join(" > ").toLowerCase();
}

export async function fetchDiagram(topic, parentPath = []) {
  const res = await fetch(`${API_BASE}/diagram`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topic, parent_path: parentPath }),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const detail =
      (payload && typeof payload.detail === "string" && payload.detail) ||
      `Request failed (${res.status})`;
    throw new Error(detail);
  }
  return payload;
}

export function compressImageFile(file, maxDimension = 1280) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error("No image file selected."));
      return;
    }
    const isImageMime = typeof file.type === "string" && file.type.startsWith("image/");
    const isImageExt = /\.(png|jpe?g|webp)$/i.test(file.name || "");
    if (!isImageMime && !isImageExt) {
      reject(new Error("Please upload or paste a PNG, JPEG, or WebP image."));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.onload = () => {
      const srcDataUrl = String(reader.result || "");
      const img = new Image();
      img.onload = () => {
        try {
          const origW = img.naturalWidth || img.width;
          const origH = img.naturalHeight || img.height;
          if (!origW || !origH) {
            throw new Error("Invalid image dimensions.");
          }
          const scale = Math.min(1, maxDimension / Math.max(origW, origH));
          const targetW = Math.max(1, Math.round(origW * scale));
          const targetH = Math.max(1, Math.round(origH * scale));

          const canvas = document.createElement("canvas");
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            throw new Error("Canvas context unavailable.");
          }
          // Paint solid white background first so transparent PNG sketches stay crisp
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);

          const jpegDataUrl = canvas.toDataURL("image/jpeg", 0.85);
          const commaIdx = jpegDataUrl.indexOf(",");
          resolve({
            base64: commaIdx >= 0 ? jpegDataUrl.slice(commaIdx + 1) : jpegDataUrl,
            mimeType: "image/jpeg",
            previewDataUrl: jpegDataUrl,
            fileName: file.name || "pasted-image.jpg",
          });
        } catch (err) {
          reject(err instanceof Error ? err : new Error("Failed to process image."));
        }
      };
      img.onerror = () => {
        // Fallback for valid PNG/JPEG/WebP if Image decode fails
        if (file.size <= 4 * 1024 * 1024 && srcDataUrl.includes(",")) {
          resolve({
            base64: srcDataUrl.slice(srcDataUrl.indexOf(",") + 1),
            mimeType: file.type || "image/jpeg",
            previewDataUrl: srcDataUrl,
            fileName: file.name || "uploaded-image",
          });
        } else {
          reject(new Error("Unsupported image format. Please use PNG, JPEG, or WebP."));
        }
      };
      img.src = srcDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export async function fetchDiagramFromImage({ imageBase64, mimeType = "image/jpeg", hint = "" }) {
  const res = await fetch(`${API_BASE}/diagram-from-image`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      image_base64: imageBase64,
      mime_type: mimeType,
      hint: (hint || "").trim(),
    }),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const detail =
      (payload && typeof payload.detail === "string" && payload.detail) ||
      `Photo diagram failed (${res.status})`;
    throw new Error(detail);
  }
  return payload;
}

export async function fetchWhatIf(part, path = [], otherParts = []) {
  const res = await fetch(`${API_BASE}/what-if`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      part,
      path,
      other_parts: otherParts,
    }),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const detail =
      (payload && typeof payload.detail === "string" && payload.detail) ||
      `Simulation failed (${res.status})`;
    throw new Error(detail);
  }
  return payload;
}

export async function fetchPartDetail(part, path = []) {
  const res = await fetch(`${API_BASE}/part-detail`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ part, path }),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const detail =
      (payload && typeof payload.detail === "string" && payload.detail) ||
      `Part detail failed (${res.status})`;
    throw new Error(detail);
  }
  return payload;
}

export async function fetchVocalTourScript({ title, summary, path = [], parts = [] }) {
  const res = await fetch(`${API_BASE}/vocal-tour/script`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title,
      summary: summary || "",
      path,
      parts: parts.map((p) => ({
        index: p.index,
        label: p.label,
        description: p.description || "",
      })),
    }),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const detail =
      (payload && typeof payload.detail === "string" && payload.detail) ||
      `Vocal walkthrough script failed (${res.status})`;
    throw new Error(detail);
  }
  return payload;
}

export async function fetchVocalTourSpeech(text, voiceId = "LFZvm12tW_z0xfGo") {
  const res = await fetch(`${API_BASE}/vocal-tour/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice_id: voiceId }),
  });

  if (!res.ok) {
    let detail = `Gradium speech synthesis failed (${res.status})`;
    try {
      const payload = await res.json();
      if (payload && typeof payload.detail === "string" && payload.detail) {
        detail = payload.detail;
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(detail);
  }
  return res.blob();
}

export function isSafeHttpUrl(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url.trim());
}

export function getHostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
