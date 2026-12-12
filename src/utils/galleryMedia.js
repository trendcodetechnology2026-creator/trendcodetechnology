export function getYouTubeId(url) {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([A-Za-z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const match = trimmed.match(re);
    if (match && match[1]) return match[1];
  }
  return null;
}

export function getVimeoId(url) {
  if (!url || typeof url !== "string") return null;
  const match = url.trim().match(/(?:vimeo\.com\/|player\.vimeo\.com\/video\/)(\d+)/);
  return match && match[1] ? match[1] : null;
}

export function getVideoEmbedUrl(url) {
  const ytId = getYouTubeId(url);
  if (ytId) return `https://www.youtube.com/embed/${ytId}?rel=0`;
  const vimeoId = getVimeoId(url);
  if (vimeoId) return `https://player.vimeo.com/video/${vimeoId}`;
  return null;
}

export function getVideoThumbnailUrl(url) {
  const ytId = getYouTubeId(url);
  if (ytId) return `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`;
  return null;
}

export function isVideoUrl(url) {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim().toLowerCase();
  if (trimmed.startsWith("data:video/")) return true;
  if (/\.(mp4|webm|mov|m4v|ogg|ogv)(\?.*)?$/i.test(trimmed)) return true;
  if (getYouTubeId(url) || getVimeoId(url)) return true;
  return false;
}

export function isVideoItem(item) {
  if (!item) return false;
  if (item.mediaType === "video") return true;
  if (item.videoUrl && !item.imageUrl) return true;
  if (isVideoUrl(item.videoUrl || item.imageUrl)) return true;
  return false;
}

export function getGalleryMediaUrl(item) {
  if (!item) return "";
  return item.videoUrl || item.imageUrl || "";
}
