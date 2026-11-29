function metadataString(metadata: unknown, key: string): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const value = (metadata as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function getAuthDisplayName(metadata: unknown): string | null {
  return metadataString(metadata, "full_name") ?? metadataString(metadata, "name");
}

export function getAuthAvatarUrl(metadata: unknown): string | null {
  return metadataString(metadata, "avatar_url") ?? metadataString(metadata, "picture");
}
