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
