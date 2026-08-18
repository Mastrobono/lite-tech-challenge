"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getRelatedPosts, createPost, CreatePostData, RelatedPost } from "@/services/postsApi";
import { getLocalPosts } from "@/lib/demoPosts";

/**
 * Hook to fetch related posts using React Query
 * Optimized for immediate execution and fast loading
 */
export function useRelatedPosts() {
  return useQuery<RelatedPost[]>({
    queryKey: ["relatedPosts"],
    queryFn: getRelatedPosts,
    staleTime: 1000 * 60 * 5, // 5 minutes - data stays fresh for 5 minutes
    gcTime: 1000 * 60 * 30, // 30 minutes - cache persists longer
    refetchOnWindowFocus: false,
    refetchOnMount: false, // Don't refetch on mount, use stale data first
    refetchOnReconnect: false,
    retry: 1, // Only retry once on failure
    retryDelay: 500, // Retry after 500ms
    // Show stale data immediately, then revalidate in background
    placeholderData: (previousData) => previousData,
  });
}

/**
 * Hook to get a single related post by ID from React Query cache
 * Returns the post if found in cache, undefined otherwise
 */
export function useRelatedPostById(id: number): RelatedPost | undefined {
  const queryClient = useQueryClient();
  const relatedPosts = queryClient.getQueryData<RelatedPost[]>(["relatedPosts"]);

  const cached = relatedPosts?.find((post) => post.id === id);
  if (cached) return cached;

  // Landing straight on a post this visitor created means the query cache is
  // still empty and the server never had the post to begin with. Read it back
  // from the browser so the page renders instead of loading forever.
  return getLocalPosts().find((post) => post.id === id);
}

/**
 * Hook to create a post and invalidate related posts query
 */
export function useCreatePost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: CreatePostData) => createPost(data),
    onSuccess: () => {
      // Invalidate and refetch related posts after creating a new post
      queryClient.invalidateQueries({ queryKey: ["relatedPosts"] });
    },
  });
}

