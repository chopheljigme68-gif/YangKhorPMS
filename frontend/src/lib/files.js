// Upload limits and link clean-up.

export const MAX_FILE_MB = 20;

export const validateFiles = (fileList) => {
  const files = Array.from(fileList || []);
  const accepted = [];
  const rejected = [];
  for (const f of files) {
    if (f.size > MAX_FILE_MB * 1024 * 1024) rejected.push(f.name);
    else accepted.push(f);
  }
  return { accepted, rejected };
};

export const normalizeUrl = (raw) => {
  const trimmed = (raw || "").trim();
  if (!trimmed || trimmed.includes("://")) return trimmed;
  return `https://${trimmed}`;
};
