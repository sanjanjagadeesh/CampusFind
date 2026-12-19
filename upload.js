import {
  PRIVATE_EVIDENCE_BUCKET,
  PUBLIC_PHOTOS_BUCKET,
  supabase
} from "./supabase-config.js";

const ALLOWED_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

const EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

// Check a photo before a report is saved
export function validateItemPhoto(file) {
  if (!file) {
    return;
  }

  if (!ALLOWED_PHOTO_TYPES.includes(file.type)) {
    throw new Error("Only JPG, PNG and WebP images are allowed.");
  }

  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Image size must not exceed 5 MB.");
  }
}

// Upload an item photo to Supabase Storage
export async function uploadItemPhoto(file, itemId, isPrivate = false, userId = null) {
  if (!file) {
    throw new Error("Please select an image.");
  }

  validateItemPhoto(file);

  const extension = EXTENSIONS[file.type];
  if (!extension) {
    throw new Error("Only JPG, PNG and WebP images are allowed.");
  }

  const bucket = isPrivate ? PRIVATE_EVIDENCE_BUCKET : PUBLIC_PHOTOS_BUCKET;

  // Private evidence RLS requires the first folder segment to match auth.uid()
  const filePath = isPrivate
    ? `${userId || itemId}/${itemId}/${crypto.randomUUID()}.${extension}`
    : `${itemId}/${crypto.randomUUID()}.${extension}`;

  const { data, error } = await supabase.storage
    .from(bucket)
    .upload(filePath, file, {
      cacheControl: "3600",
      upsert: false,
      contentType: file.type
    });

  if (error) {
    throw error;
  }

  if (isPrivate) {
    const { data: signedData, error: signedError } = await supabase.storage
      .from(bucket)
      .createSignedUrl(data.path, 3600);

    if (signedError) {
      throw signedError;
    }

    return {
      path: data.path,
      url: signedData.signedUrl,
      bucket
    };
  }

  const { data: publicData } = supabase.storage
    .from(bucket)
    .getPublicUrl(data.path);

  return {
    path: data.path,
    url: publicData.publicUrl,
    bucket
  };
}

// Upload a public photo and record it in public.item_photos
export async function attachPublicPhoto(itemId, file) {
  const uploaded = await uploadItemPhoto(file, itemId, false);

  const { error } = await supabase
    .from("item_photos")
    .insert({
      item_id: itemId,
      storage_path: uploaded.path,
      is_primary: true
    });

  if (error) {
    try {
      await deleteItemPhoto(uploaded.bucket, uploaded.path);
    } catch (deleteError) {
      console.error("Could not remove unused photo:", deleteError.message);
    }

    return {
      saved: false,
      reason: error.message
    };
  }

  return {
    saved: true,
    path: uploaded.path,
    url: uploaded.url
  };
}

// Delete an uploaded photo
export async function deleteItemPhoto(bucket, filePath) {
  const { error } = await supabase.storage
    .from(bucket)
    .remove([filePath]);

  if (error) {
    console.error("Photo deletion failed:", error.message);
    throw error;
  }

  return true;
}
