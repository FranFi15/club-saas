/**
 * Lowercase and strip diacritics so "lopez" matches "López" / "LÓPEZ".
 */
export function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function includesSearch(haystack, query) {
  const q = normalizeSearchText(query).trim();
  if (!q) return true;
  return normalizeSearchText(haystack).includes(q);
}
