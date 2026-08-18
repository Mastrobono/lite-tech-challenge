"use client";

import React, { useState, useEffect, useRef } from "react";
import { useForm, Controller } from "react-hook-form";
import { useMutation } from "@tanstack/react-query";
import { clsx } from "clsx";
import InputText from "../ui/InputText";
import InputFile from "../ui/InputFile";
import LoaderBar from "../ui/LoaderBar";
import Button from "../ui/Button";
import { useCreatePost } from "@/hooks/useRelatedPosts";
import type { CreatePostResponse } from "@/services/postsApi";

export interface ModalFormData {
  title: string;
  image: FileList | null;
}

export interface ModalProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "onSubmit"> {
  headline?: string;
  subheadline?: string;
  successText?: string;
  buttonText?: string;
  successButtonText?: string;
  onClose?: () => void;
  onSubmit?: (data: ModalFormData) => Promise<void>;
}

// Mock API function for uploading image locally (client-side)
// NOTE: This simulates client-side image processing/validation
// In production, this would upload to a temporary storage or process the image
const mockUploadImageLocal = async (file: File): Promise<File> => {
  // Simulate processing delay
  await new Promise((resolve) => setTimeout(resolve, 500));
  return file;
};

// Hard ceiling for a submit attempt. Render's free tier cold-starts in ~50s, so
// this is generous on purpose: it exists to guarantee the form always comes
// back, not to cut off a slow-but-healthy request.
const SUBMIT_TIMEOUT_MS = 60000;

const TIMEOUT_SENTINEL = "__submit_timeout__";

/** Rejects with TIMEOUT_SENTINEL if `promise` hasn't settled within `ms`. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(TIMEOUT_SENTINEL)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/**
 * Turn whatever the API layer threw into something a reader can act on.
 * Raw messages like "Internal server error" tell the user nothing about
 * whether their post was saved or whether retrying is worth it.
 */
function toReadableError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  const status = (error as { status?: number } | null)?.status;

  if (message === TIMEOUT_SENTINEL) {
    return "The server took too long to respond. Your post wasn't saved — please try again.";
  }
  if (typeof status === "number" && status >= 500) {
    return "The post service is temporarily unavailable, so your post wasn't saved. Please try again later.";
  }
  if (typeof status === "number" && status === 413) {
    return "That image is too large. Please pick one under 5MB.";
  }
  if (typeof status === "number" && status >= 400) {
    return message || "We couldn't accept that post. Please review the fields and try again.";
  }
  if (message.startsWith("Network error") || message.startsWith("Connection error")) {
    return "We couldn't reach the server. Check your connection and try again.";
  }
  return message || "We couldn't publish your post. Please try again.";
}

const Modal = React.forwardRef<HTMLDivElement, ModalProps>(
  function Modal(
    {
      className,
      headline = "Upload your post",
      subheadline = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Suspendisse commodo libero.",
      successText = "Your post was successfully uploaded!",
      buttonText = "Confirm",
      successButtonText = "Done",
      onClose,
      onSubmit,
      ...props
    },
    ref
  ) {
    const [localUploadProgress, setLocalUploadProgress] = useState(0);
    const [localUploadStatus, setLocalUploadStatus] = useState<"idle" | "loading" | "success" | "failure">("idle");
    const [uploadedFile, setUploadedFile] = useState<File | null>(null);
    const [isSuccess, setIsSuccess] = useState(false);
    const [imageError, setImageError] = useState(false);
    const [submitError, setSubmitError] = useState<string | null>(null);
    // Owned locally rather than derived from the mutation: React Query can leave
    // a mutation parked in `pending` (e.g. a paused retry), and the form must
    // still come back for the user either way.
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [savedLocally, setSavedLocally] = useState(false);
    const progressIntervalRef = useRef<NodeJS.Timeout | null>(null);
    
    // Use the createPost mutation hook
    const createPostMutation = useCreatePost();

    const {
      register,
      handleSubmit,
      control,
      formState: { errors },
      watch,
      reset,
      setValue,
      trigger,
    } = useForm<ModalFormData>({
      defaultValues: {
        title: "",
        image: null,
      },
    });

    const imageFile = watch("image");

    // Mutation for local image upload (when file is selected)
    const imageUploadMutation = useMutation({
      mutationFn: async (file: File) => {
        // Validate file type before starting upload
        if (!file.type.startsWith("image/")) {
          console.error("❌ [Modal] Invalid file type in mutation", { fileType: file.type });
          setLocalUploadStatus("failure");
          throw new Error("File must be an image");
        }

        setLocalUploadProgress(0);
        setLocalUploadStatus("loading");
        
        // Clear any existing interval
        if (progressIntervalRef.current) {
          clearInterval(progressIntervalRef.current);
          progressIntervalRef.current = null;
        }
        
        // Simulate progress updates
        return new Promise<File>((resolve, reject) => {
          let progress = 0;
          
          const progressInterval = setInterval(() => {
            progress += 10;
            setLocalUploadProgress(progress);
            
            if (progress >= 100) {
              clearInterval(progressInterval);
              progressIntervalRef.current = null;
              mockUploadImageLocal(file)
                .then((result) => {
                  setLocalUploadStatus("success");
                  setUploadedFile(result);
                  // Keep success state for 1 second before resolving
                  setTimeout(() => {
                    resolve(result);
                  }, 1000);
                })
                .catch((error) => {
                  console.error("❌ [Modal] Error in mockUploadImageLocal", error);
                  setLocalUploadStatus("failure");
                  reject(error);
                });
            }
          }, 200);
          
          progressIntervalRef.current = progressInterval;
        });
      },
      onError: (error) => {
        console.error("❌ [Modal] imageUploadMutation error", {
          error,
          errorMessage: error.message,
          stack: error.stack,
        });
      },
      onSuccess: () => {
        // Success handled in onMutate
      },
    });

    // Handle form submission with API
    const handleApiSubmit = async (data: ModalFormData) => {
      if (!uploadedFile) {
        throw new Error("Image is required");
      }

      if (onSubmit) {
        // Use custom onSubmit if provided
        return await onSubmit(data);
      }

      // Use the API mutation
      return await createPostMutation.mutateAsync({
        title: data.title,
        image: uploadedFile,
        // topic is optional, can be added later if needed
      });
    };

    // Handle file selection - trigger local upload
    useEffect(() => {
      // Only start upload if:
      // 1. There's a file selected
      // 2. Status is idle (not loading, success, or failure)
      // 3. Mutation is not in error state (prevents auto-retry after failure)
      if (
        imageFile && 
        imageFile.length > 0 && 
        localUploadStatus === "idle" &&
        imageUploadMutation.status !== "error"
      ) {
        const file = imageFile[0];
        
        // Clear error when file is selected
        setImageError(false);
        
        // Validate file type before starting upload
        if (!file.type.startsWith("image/")) {
          console.error("❌ [Modal] Invalid file type", { fileType: file.type });
          setLocalUploadStatus("failure");
          setLocalUploadProgress(0);
          return;
        }
        
        imageUploadMutation.mutate(file);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [imageFile, localUploadStatus]);

    // Reset local upload state when image is cleared
    useEffect(() => {
      if (!imageFile || imageFile.length === 0) {
        // Clear progress interval if it exists
        if (progressIntervalRef.current) {
          clearInterval(progressIntervalRef.current);
          progressIntervalRef.current = null;
        }
        setLocalUploadProgress(0);
        setLocalUploadStatus("idle");
        setUploadedFile(null);
        setImageError(false);
        imageUploadMutation.reset();
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [imageFile]);

    // Cleanup interval on unmount
    useEffect(() => {
      return () => {
        if (progressIntervalRef.current) {
          clearInterval(progressIntervalRef.current);
          progressIntervalRef.current = null;
        }
      };
    }, []);

    const onFormSubmit = async (data: ModalFormData) => {
      // Clear previous errors
      setSubmitError(null);
      
      // Validate title field
      const isTitleValid = await trigger("title");
      
      // Validate image
      const isImageValid = localUploadStatus === "success" && uploadedFile;
      
      // If title is invalid, react-hook-form will show the error automatically
      if (!isTitleValid) {
        // Title error is handled by react-hook-form
      }
      
      // If image is missing, show error state
      if (!isImageValid) {
        setImageError(true);
      }
      
      // Only submit if both are valid
      if (!isTitleValid || !isImageValid) {
        return;
      }
      
      // Clear errors if both are valid
      setImageError(false);
      setIsSubmitting(true);

      try {
        const result = await withTimeout(handleApiSubmit(data), SUBMIT_TIMEOUT_MS);
        // Say plainly where the post ended up. The write API sleeps on its free
        // tier, and in that case the post lives in this browser only.
        setSavedLocally(
          !!(result && typeof result === "object" && (result as CreatePostResponse).isLocal)
        );
        setIsSuccess(true);
        setSubmitError(null); // Clear any previous errors
      } catch (error) {
        console.error("❌ Modal Submit Error:", error);
        setSubmitError(toReadableError(error));

        // Drop the failed attempt so the next Confirm starts from a clean
        // mutation instead of inheriting a stuck or paused one.
        createPostMutation.reset();
      } finally {
        // Always release the form: the user keeps their title and image and can
        // retry, close, or change the file.
        setIsSubmitting(false);
      }
    };

    const handleSuccessButtonClick = () => {
      // Close modal first, then reset state after animation completes
      onClose?.();
      
      // Reset state after a short delay to allow modal close animation to start
      // This prevents the user from seeing the empty form state
      setTimeout(() => {
        reset();
        setIsSuccess(false);
        setSavedLocally(false);
        setLocalUploadProgress(0);
        setLocalUploadStatus("idle");
        setUploadedFile(null);
        setImageError(false);
        setSubmitError(null);
        imageUploadMutation.reset();
        createPostMutation.reset();
      }, 300); // Wait for modal close animation to complete
    };

    const handleCancelUpload = () => {
      // Clear progress interval if it exists
      if (progressIntervalRef.current) {
        clearInterval(progressIntervalRef.current);
        progressIntervalRef.current = null;
      }
      
      // Cancel the mutation
      imageUploadMutation.reset();
      
      // Reset all states
      setLocalUploadProgress(0);
      setLocalUploadStatus("idle");
      setUploadedFile(null);
      setImageError(false);
      
      // Clear the file input
      setValue("image", null);
    };

    const handleRetryUpload = () => {
      // Reset everything and go back to InputFile state
      // Clear progress interval if it exists
      if (progressIntervalRef.current) {
        clearInterval(progressIntervalRef.current);
        progressIntervalRef.current = null;
      }
      
      // Cancel the mutation
      imageUploadMutation.reset();
      
      // Reset all states
      setLocalUploadProgress(0);
      setLocalUploadStatus("idle");
      setUploadedFile(null);
      setImageError(false);
      
      // Clear the file input to allow selecting a new file or the same file again
      setValue("image", null);
    };

    const showLoaderBar = localUploadStatus === "loading" || localUploadStatus === "success" || localUploadStatus === "failure";

    return (
      <div
        ref={ref}
        className={clsx(
          "w-full md:w-[640px]",
          "bg-primary-lime border-2 border-neutral-black",
          "shadow-hard-black",
          "p-10",
          "font-space-grotesk", // Ensure font consistency in Portal context
          className
        )}
        {...props}
      >
        {/* Close Button */}
        <div className="block p-[10px] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 flex items-center justify-center cursor-pointer hover:opacity-70 transition-opacity"
            aria-label="Close modal"
          >
            <img
              src="/assets/mark-modal.svg"
              alt="Close"
              className="w-full h-full"
            />
          </button>
        </div>

        {/* Content */}
        <div className="flex flex-col items-center gap-6">
          {/* Headline and Subheadline Container */}
          <div className="w-full md:max-w-[480px] flex flex-col items-center gap-6">
            {/* Headline */}
            {!isSuccess ? (
              <h2 className="text-h-modal-tight text-center text-brand-indigo">
                {headline}
              </h2>
            ) : (
              <h2 className="text-h-modal-tight text-center text-brand-indigo">
                {successText}
              </h2>
            )}

            {/* Subheadline (only show in form state) */}
            {!isSuccess && (
              <p className="text-b-modal text-center text-neutral-dark-gray">
                {subheadline}
              </p>
            )}

            {/* Be upfront when the post did not reach the server */}
            {isSuccess && savedLocally && (
              <p className="text-b-modal text-center text-neutral-dark-gray">
                The demo backend is asleep right now, so your post is saved in
                this browser only — it will show up in Related Posts as if it
                were live.
              </p>
            )}
          </div>

          {/* Form Content */}
          {!isSuccess && (
            <form
              onSubmit={handleSubmit(onFormSubmit)}
              className="w-full flex flex-col items-center gap-6"
            >
              {/* Inputs Container */}
              <div className="w-full md:max-w-[400px] flex flex-col gap-6">
                {/* Input Text */}
                <InputText
                  {...register("title", {
                    required: "Post title is required",
                    onChange: () => {
                      // Clear image error when user starts typing (in case it was set)
                      if (imageError && localUploadStatus === "success" && uploadedFile) {
                        setImageError(false);
                      }
                    },
                  })}
                  label="Post Title"
                  placeholder="Post Title"
                  error={errors.title?.message}
                  disabled={isSubmitting}
                />

                {/* Error message for API submission */}
                {submitError && (
                  <div
                    role="alert"
                    aria-live="polite"
                    className="text-xs-label text-status-fail text-center"
                  >
                    {submitError}
                  </div>
                )}

                {/* Input File or LoaderBar */}
                {!showLoaderBar ? (
                  <Controller
                    name="image"
                    control={control}
                    rules={{ required: "Image is required" }}
                    render={({ field: { onChange, value, ref, ...field }, fieldState: { error } }) => (
                      <div className="flex flex-col">
                        <InputFile
                          {...field}
                          accept="image/*"
                          disabled={isSubmitting}
                          error={imageError}
                          onFileChange={(files) => {
                            onChange(files);
                          }}
                        />
                        {error && (
                          <div className="mt-1 text-xs-label text-status-fail">
                            {error.message}
                          </div>
                        )}
                      </div>
                    )}
                  />
                ) : (
                  <LoaderBar
                    progress={localUploadProgress}
                    status={
                      localUploadStatus === "success"
                        ? "success"
                        : localUploadStatus === "failure"
                        ? "failure"
                        : "loading"
                    }
                    onCancel={localUploadStatus === "loading" ? handleCancelUpload : undefined}
                    onRetry={localUploadStatus === "failure" ? handleRetryUpload : undefined}
                    onChange={localUploadStatus === "success" ? handleCancelUpload : undefined}
                  />
                )}
              </div>

              {/* Submit Button */}
              <div className="flex justify-center">
                <Button
                  variant="black"
                  className="!w-auto"
                  disabled={isSubmitting || localUploadStatus === "failure"}
                  onClick={(e) => {
                    e.preventDefault();
                    handleSubmit(onFormSubmit)();
                  }}
                >
                  {isSubmitting ? "Submitting..." : buttonText}
                </Button>
              </div>
            </form>
          )}

          {/* Success Button */}
          {isSuccess && (
            <div className="flex justify-center">
              <Button
                variant="black"
                className="!w-auto"
                onClick={handleSuccessButtonClick}
              >
                {successButtonText}
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  }
);

Modal.displayName = "Modal";

export default Modal;
