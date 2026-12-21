// The PER login token travels in the RPC URL. No error text may carry it anywhere: not to
// the screen, not to the console, not to a report.

/** Removes login tokens and URL query strings from any text. */
export function scrub(text: string): string {
  return text
    .replace(/([?&](?:token|auth|key|access_token)=)[^&\s"'<>)]+/gi, "$1[removed]")
    .replace(/(wss?|https?):\/\/[^\s"'<>)]*\?[^\s"'<>)]*/gi, (u) => u.split("?")[0] + "?[removed]")
    .replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, "[removed]"); // a bare JWT
}

/** A short, safe message for the player. */
export function errorText(e: unknown): string {
  const x = e as { name?: string; message?: string } | null;
  const text = x?.message ? String(x.message) : String(e);
  return scrub(text).slice(0, 200);
}
