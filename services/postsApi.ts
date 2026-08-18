/**
 * API Service for NestJS Backend
 * Base URL: http://localhost:3001/api (development)
 * Production: https://litebox-challenge-webservice.onrender.com/api
 */

import { getLocalPosts, saveLocalPost, toThumbnailDataUrl } from "@/lib/demoPosts";

// Ensure API_BASE_URL always ends with /api
const getApiBaseUrl = () => {
  const envUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api";
  // If URL doesn't end with /api, add it
  if (!envUrl.endsWith("/api")) {
    return envUrl.endsWith("/") ? `${envUrl}api` : `${envUrl}/api`;
  }
  return envUrl;
};

const API_BASE_URL = getApiBaseUrl();

export interface RelatedPost {
  id: number;
  title: string;
  topic?: string;
  imageUrl: string;
  createdAt: string;
}

export interface CreatePostResponse {
  message: string;
  post: RelatedPost;
  /** True when the backend was unreachable and the post was kept in-browser. */
  isLocal?: boolean;
}

export interface CreatePostData {
  title: string;
  topic?: string;
  image: File;
}

/**
 * How long to wait on the write API before falling back to local storage.
 * The backend runs on a free tier that sleeps after 15 minutes and can take
 * well over a minute to wake — far longer than anyone will wait on a form.
 */
const WRITE_TIMEOUT_MS = 6000;

/** Same idea for reads, which only enrich the list and must never block it. */
const READ_TIMEOUT_MS = 2500;

function withAbort(ms: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

/**
 * Create a post, preferring the real backend and falling back to the visitor's
 * own browser when it is unreachable. `post.isLocal` says which happened, so
 * the UI can be honest about it.
 */
export async function createPost(data: CreatePostData): Promise<CreatePostResponse> {
  try {
    return await createPostOnServer(data);
  } catch (error) {
    // Validation problems are the user's to fix — do not paper over them by
    // saving locally. Only unavailability falls back.
    const status = (error as { status?: number } | null)?.status;
    if (typeof status === "number" && status >= 400 && status < 500) {
      throw error;
    }

    const imageUrl = await toThumbnailDataUrl(data.image);
    const post = saveLocalPost({ title: data.title, topic: data.topic, imageUrl });
    return { message: "Post saved in this browser", post, isLocal: true };
  }
}

async function createPostOnServer(data: CreatePostData): Promise<CreatePostResponse> {
  const formData = new FormData();
  formData.append("title", data.title);
  if (data.topic) {
    formData.append("topic", data.topic);
  }
  formData.append("image", data.image);

  const url = `${API_BASE_URL}/posts/related`;
  const { signal, done } = withAbort(WRITE_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: "POST",
      body: formData,
      signal,
    });

    if (!response.ok) {
      let errorData;
      const contentType = response.headers.get("content-type");
      
      // Try to get error details
      let responseText = "";
      try {
        responseText = await response.clone().text();
      } catch (_e) {
        // If we can't read the text, continue with empty string
      }
      
      if (contentType && contentType.includes("application/json")) {
        try {
          errorData = await response.json();
          console.error("Error Response (JSON):", errorData);
          console.error("Full error object:", JSON.stringify(errorData, null, 2));
        } catch (_e) {
          console.error("Error Response (Text):", responseText);
          errorData = { message: responseText || "Failed to create post" };
        }
      } else {
        console.error("Error Response (Text):", responseText);
        errorData = { message: responseText || "Failed to create post" };
      }
      
      // Log additional debugging info
      console.error("Response Status:", response.status, response.statusText);
      console.error("Response Headers:", Object.fromEntries(response.headers.entries()));
      console.error("Request URL:", url);
      
      // Create more detailed error message
      const errorMessage = errorData.message || errorData.error || `Error ${response.status}: ${response.statusText}`;
      const detailedError = new Error(errorMessage);
      (detailedError as any).status = response.status;
      (detailedError as any).responseData = errorData;
      (detailedError as any).url = url;
      throw detailedError;
    }

    const result = await response.json();
    return result;
  } catch (error) {
    console.error("❌ Request Failed:", error);

    // Handle CORS and network errors specifically
    if (error instanceof TypeError && error.message === "Failed to fetch") {
      throw new Error("Network error: Unable to reach the server. Please check your connection and ensure CORS is configured on the backend.");
    }

    // Re-throw with more context if it's not already an Error
    if (error instanceof Error) {
      throw error;
    }
    throw new Error(`Connection error: ${String(error)}`);
  } finally {
    done();
  }
}

/**
 * Get the latest posts: whatever the backend returns, with any posts this
 * visitor created locally layered on top. A sleeping backend costs the list
 * nothing — it just shows the local ones.
 */
export async function getRelatedPosts(): Promise<RelatedPost[]> {
  const local = getLocalPosts();

  let remote: RelatedPost[] = [];
  try {
    remote = await getRelatedPostsFromServer();
  } catch {
    // Reads are best-effort: the local posts are still worth showing.
    remote = [];
  }

  const merged = [...local, ...remote.filter((r) => !local.some((l) => l.id === r.id))];
  return merged.slice(0, 3);
}

async function getRelatedPostsFromServer(): Promise<RelatedPost[]> {
  const url = `${API_BASE_URL}/posts/related`;
  const { signal, done } = withAbort(READ_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal,
      method: "GET",
      // For client-side fetching, let React Query handle caching
      // Using default cache to allow browser and React Query to optimize
      cache: "default",
    });

    if (!response.ok) {
      let errorData;
      const contentType = response.headers.get("content-type");
      
      // Try to get error details
      let responseText = "";
      try {
        responseText = await response.clone().text();
      } catch (_e) {
        // If we can't read the text, continue with empty string
      }
      
      if (contentType && contentType.includes("application/json")) {
        try {
          errorData = await response.json();
          console.error("Error Response (JSON):", errorData);
          console.error("Full error object:", JSON.stringify(errorData, null, 2));
        } catch (_e) {
          console.error("Error Response (Text):", responseText);
          errorData = { message: responseText || "Failed to fetch posts" };
        }
      } else {
        console.error("Error Response (Text):", responseText);
        errorData = { message: responseText || "Failed to fetch posts" };
      }
      
      // Log additional debugging info
      console.error("Response Status:", response.status, response.statusText);
      console.error("Response Headers:", Object.fromEntries(response.headers.entries()));
      console.error("Request URL:", url);
      
      // Create more detailed error message
      const errorMessage = errorData.message || errorData.error || `Error ${response.status}: ${response.statusText}`;
      const detailedError = new Error(errorMessage);
      (detailedError as any).status = response.status;
      (detailedError as any).responseData = errorData;
      (detailedError as any).url = url;
      throw detailedError;
    }

    const result = await response.json();
    return result;
  } catch (error) {
    console.error("❌ Request Failed:", error);
    
    // Handle CORS and network errors specifically
    if (error instanceof TypeError && error.message === "Failed to fetch") {
      throw new Error("Network error: Unable to reach the server. Please check your connection and ensure CORS is configured on the backend.");
    }
    
    // Re-throw with more context if it's not already an Error
    if (error instanceof Error) {
      throw error;
    }
    throw new Error(`Connection error: ${String(error)}`);
  } finally {
    done();
  }
}

