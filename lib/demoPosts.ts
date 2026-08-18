/**
 * Client-side fallback for user-created posts.
 *
 * The write API behind this blog runs on a free tier that sleeps after 15
 * minutes of inactivity and can take a minute to wake. That is fine for a
 * take-home, but this site is also a portfolio piece: a visitor who clicks
 * "New post" should see their post appear, not a spinner or an apology.
 *
 * So creation degrades in two steps: talk to the real backend when it answers
 * quickly, and otherwise keep the post in the visitor's own browser. Reads
 * merge both sources. Nothing here is presented as server state — the caller
 * gets an `isLocal` flag and tells the user plainly.
 */

import type { RelatedPost } from "@/services/postsApi";

const STORAGE_KEY = "litetech:demo-posts";
const MAX_LOCAL_POSTS = 3;

/** Longest edge for the stored thumbnail. localStorage caps out around 5MB. */
const THUMB_MAX_EDGE = 640;
const THUMB_QUALITY = 0.72;

export interface LocalPost extends RelatedPost {
  isLocal: true;
}

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

/**
 * Shrink an uploaded image into a data URL small enough to keep in
 * localStorage. Falls back to a plain data URL if canvas is unavailable.
 */
export async function toThumbnailDataUrl(file: File): Promise<string> {
  if (!isBrowser() || typeof document === "undefined") return "";

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new window.Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode the selected image"));
      el.src = objectUrl;
    });

    const scale = Math.min(1, THUMB_MAX_EDGE / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));

    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    return canvas.toDataURL("image/jpeg", THUMB_QUALITY);
  } catch {
    return "";
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function getLocalPosts(): LocalPost[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is LocalPost =>
        !!p && typeof p === "object" && typeof (p as LocalPost).title === "string"
    );
  } catch {
    // Corrupted or unavailable storage is not worth surfacing to the reader.
    return [];
  }
}

/**
 * Persist a post locally. Ids are negative so they can never collide with
 * server ids, which makes local entries easy to spot downstream.
 */
export function saveLocalPost(input: {
  title: string;
  topic?: string;
  imageUrl: string;
}): LocalPost {
  const post: LocalPost = {
    id: -Date.now(),
    title: input.title,
    topic: input.topic,
    imageUrl: input.imageUrl,
    createdAt: new Date().toISOString(),
    isLocal: true,
  };

  if (!isBrowser()) return post;

  const next = [post, ...getLocalPosts()].slice(0, MAX_LOCAL_POSTS);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Quota exceeded: drop the image and keep the post itself.
    try {
      const lean = next.map((p) => ({ ...p, imageUrl: p.imageUrl.startsWith("data:") ? "" : p.imageUrl }));
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(lean));
    } catch {
      // Storage is unusable (private mode, disabled). The post still shows for
      // this session via the returned object; it just will not survive a reload.
    }
  }

  return post;
}

export function isLocalPost(post: RelatedPost): boolean {
  return (post as LocalPost).isLocal === true || post.id < 0;
}
