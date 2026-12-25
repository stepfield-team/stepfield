import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";

const GITHUB_API = "https://api.github.com";

export interface ExtractedArchiveFile {
  path: string;
  data: Buffer;
  sha1: string;
  size: number;
}

export interface GitHubCommitMeta {
  sha: string;
  message: string;
  authorName: string | null;
}

export interface GitHubRepoArchive {
  files: ExtractedArchiveFile[];
  totalBytes: number;
  commit: GitHubCommitMeta | null;
}

const IGNORED_SEGMENTS = new Set([
  ".git",
  "node_modules",
  ".next",
  ".turbo",
  ".vercel",
  ".DS_Store",
]);

function readNullTerminatedUtf8(buf: Buffer, start: number, end: number): string {
  let stop = start;
  while (stop < end && buf[stop] !== 0) stop++;
  return buf.subarray(start, stop).toString("utf8");
}

function parseTarSize(buf: Buffer, offset: number): number {
  const first = buf[offset] ?? 0;
  // GNU/POSIX base-256 binary size encoding
  if ((first & 0x80) !== 0) {
    let value = 0;
    for (let i = 1; i < 12; i++) {
      value = value * 256 + (buf[offset + i] ?? 0);
    }
    return value;
  }
  const raw = readNullTerminatedUtf8(buf, offset, offset + 12).trim();
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 8);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function parsePaxRecords(data: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let pos = 0;
  while (pos < data.length) {
    const spaceIdx = data.indexOf(0x20, pos);
    if (spaceIdx === -1) break;
    const lenStr = data.subarray(pos, spaceIdx).toString("ascii");
    const recLen = Number.parseInt(lenStr, 10);
    if (!Number.isFinite(recLen) || recLen <= 0 || pos + recLen > data.length) break;
    const body = data.subarray(spaceIdx + 1, pos + recLen).toString("utf8");
    const trimmed = body.endsWith("\n") ? body.slice(0, -1) : body;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx > 0) {
      out[trimmed.slice(0, eqIdx)] = trimmed.slice(eqIdx + 1);
    }
    pos += recLen;
  }
  return out;
}

function isZeroBlock(buf: Buffer, offset: number): boolean {
  const end = Math.min(offset + 512, buf.length);
  for (let i = offset; i < end; i++) {
    if (buf[i] !== 0) return false;
  }
  return true;
}

function sanitizeArchivePath(rawPath: string, stripTopLevelDir: boolean): string | null {
  let normalized = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
  while (normalized.startsWith("./")) normalized = normalized.slice(2);
  if (stripTopLevelDir) {
    const slashIdx = normalized.indexOf("/");
    if (slashIdx === -1) return null;
    normalized = normalized.slice(slashIdx + 1);
  }
  normalized = normalized.replace(/^\/+/, "");
  if (!normalized || normalized.endsWith("/")) return null;
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  for (const seg of segments) {
    if (seg === "." || seg === ".." || IGNORED_SEGMENTS.has(seg)) {
      return null;
    }
  }
  return segments.join("/");
}

/**
 * Extracts regular source files from a gzipped tar archive (GitHub tarball format).
 * Supports USTAR prefix, PAX extended headers (`path`/`size`), and GNU LongName (`L`).
 */
export function extractTarGzFiles(
  tarGz: Uint8Array,
  options?: {
    stripTopLevelDir?: boolean;
    maxFiles?: number;
    maxFileBytes?: number;
    maxTotalBytes?: number;
  },
): { files: ExtractedArchiveFile[]; totalBytes: number } {
  const stripTopLevelDir = options?.stripTopLevelDir ?? true;
  const maxFiles = options?.maxFiles ?? 6000;
  const maxFileBytes = options?.maxFileBytes ?? 20 * 1024 * 1024;
  const maxTotalBytes = options?.maxTotalBytes ?? 120 * 1024 * 1024;

  const tar = gunzipSync(Buffer.from(tarGz));
  const files: ExtractedArchiveFile[] = [];
  let totalBytes = 0;
  let offset = 0;
  let nextPax: Record<string, string> | null = null;
  let nextGnuLongName: string | null = null;

  while (offset + 512 <= tar.length) {
    if (isZeroBlock(tar, offset)) {
      break;
    }

    const headerName = readNullTerminatedUtf8(tar, offset, offset + 100);
    const headerPrefix = readNullTerminatedUtf8(tar, offset + 345, offset + 500);
    const typeByte = tar[offset + 156] ?? 0;
    const typeFlag = typeByte === 0 ? "0" : String.fromCharCode(typeByte);
    let size = parseTarSize(tar, offset + 124);
    if (nextPax?.size) {
      const paxSize = Number.parseInt(nextPax.size, 10);
      if (Number.isFinite(paxSize) && paxSize >= 0) size = paxSize;
    }

    const dataStart = offset + 512;
    const dataEnd = Math.min(dataStart + size, tar.length);
    const paddedBytes = Math.ceil(size / 512) * 512;
    offset = dataStart + paddedBytes;

    if (typeFlag === "x") {
      nextPax = parsePaxRecords(tar.subarray(dataStart, dataEnd));
      continue;
    }
    if (typeFlag === "g") {
      // Global PAX header (GitHub embeds commit comment here); skip.
      continue;
    }
    if (typeFlag === "L") {
      nextGnuLongName = readNullTerminatedUtf8(tar, dataStart, dataEnd);
      continue;
    }

    const rawPath =
      nextPax?.path ??
      nextGnuLongName ??
      (headerPrefix ? `${headerPrefix}/${headerName}` : headerName);
    nextPax = null;
    nextGnuLongName = null;

    if (typeFlag !== "0") continue;
    if (size > maxFileBytes) continue;

    const cleanPath = sanitizeArchivePath(rawPath, stripTopLevelDir);
    if (!cleanPath) continue;

    if (files.length >= maxFiles || totalBytes + size > maxTotalBytes) {
      break;
    }

    const data = Buffer.from(tar.subarray(dataStart, dataEnd));
    const sha1 = createHash("sha1").update(data).digest("hex");
    files.push({ path: cleanPath, data, sha1, size: data.length });
    totalBytes += data.length;
  }

  return { files, totalBytes };
}

/**
 * Infers a Vercel framework slug from the extracted repository's package.json.
 */
export function detectFrameworkFromArchive(
  files: readonly ExtractedArchiveFile[],
  rootDirectory?: string | null,
): string | null {
  const cleanRoot = rootDirectory?.trim().replace(/^\/+|\/+$/g, "") ?? "";
  const targetPkgPath = cleanRoot ? `${cleanRoot}/package.json` : "package.json";
  const pkgFile =
    files.find((f) => f.path === targetPkgPath) ??
    (cleanRoot ? undefined : files.find((f) => f.path === "package.json"));
  if (!pkgFile) return null;

  try {
    const pkg = JSON.parse(pkgFile.data.toString("utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ]);
    if (deps.has("next")) return "nextjs";
    if (deps.has("@remix-run/react") || deps.has("@remix-run/node")) return "remix";
    if (deps.has("astro")) return "astro";
    if (deps.has("nuxt")) return "nuxtjs";
    if (deps.has("@sveltejs/kit")) return "sveltekit";
    if (deps.has("vite")) return "vite";
    if (deps.has("gatsby")) return "gatsby";
    return null;
  } catch {
    return null;
  }
}

export async function fetchGitHubRepoArchive(args: {
  repoFullName: string;
  ref?: string | null;
  token: string;
  fetchImpl?: typeof fetch;
}): Promise<GitHubRepoArchive> {
  const { repoFullName, token, fetchImpl = fetch } = args;
  const [owner, repo] = repoFullName.split("/");
  if (!owner || !repo) {
    throw new Error(`Invalid GitHub repository name: "${repoFullName}".`);
  }
  const ref = args.ref?.trim() || "main";
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "stepfield-control-plane/1.0",
  };

  const commitPromise = fetchImpl(
    `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(ref)}`,
    { headers },
  )
    .then(async (r): Promise<GitHubCommitMeta | null> => {
      if (!r.ok) return null;
      const body = (await r.json().catch(() => null)) as {
        sha?: string;
        commit?: { message?: string; author?: { name?: string } };
      } | null;
      if (!body?.sha) return null;
      return {
        sha: body.sha,
        message: (body.commit?.message ?? "").split("\n")[0] || `Deploy ${ref}`,
        authorName: body.commit?.author?.name ?? null,
      };
    })
    .catch(() => null);

  const tarballUrl = `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tarball/${encodeURIComponent(ref)}`;
  let res = await fetchImpl(tarballUrl, {
    headers,
    redirect: "manual",
  });

  if (
    res.status === 301 ||
    res.status === 302 ||
    res.status === 303 ||
    res.status === 307 ||
    res.status === 308
  ) {
    const location = res.headers.get("location");
    if (!location) {
      throw new Error(`GitHub archive redirect missing location header for ${repoFullName}.`);
    }
    // Never forward GitHub Authorization header to codeload signed download URLs.
    res = await fetchImpl(location, {
      headers: { "User-Agent": "stepfield-control-plane/1.0" },
    });
  }

  if (!res.ok) {
    throw new Error(
      `Could not download source archive for ${repoFullName}@${ref} from GitHub (${res.status}). Confirm Stepfield's GitHub connection has read access to this repository.`,
    );
  }

  const tarGzBytes = new Uint8Array(await res.arrayBuffer());
  const extracted = extractTarGzFiles(tarGzBytes);
  if (extracted.files.length === 0) {
    throw new Error(`GitHub repository ${repoFullName}@${ref} archive contained no deployable files.`);
  }

  const commit = await commitPromise;
  return {
    files: extracted.files,
    totalBytes: extracted.totalBytes,
    commit,
  };
}
