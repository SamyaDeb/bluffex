// The Bluffex mark from the landing page: two eyes, and the stretched Anton wordmark.
export function Eyes({ className = "bx-eyes" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 84 31" aria-hidden focusable="false">
      <path d="M1 1Q1 20 14 27C23 32 34 31 37 24L30 20Q22 21 21 14ZM83 1Q83 20 70 27C61 32 50 31 47 24L54 20Q62 21 63 14Z" />
    </svg>
  );
}

export function Wordmark() {
  return <span className="bx-word">BLUFFEX</span>;
}
