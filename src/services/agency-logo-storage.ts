/** Both logo endpoints use this Space. Only logo objects have public ACLs. */
export function agencyLogoBucket(env: NodeJS.ProcessEnv = process.env) {
  return env.SPACES_BUCKET ?? "mupuviajes";
}

/** A logo replacement must never remove private website media or another agency's logo. */
export function isAgencyLogoKey(key: string | null, agencyId: number): key is string {
  const prefix = `agencies/${agencyId}/`;
  return (
    !!key &&
    key.startsWith(prefix) &&
    /^logo-[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp|svg)$/i.test(key.slice(prefix.length))
  );
}
